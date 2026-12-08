import { SaxesParser } from "saxes";
import { ApiError, isApiError } from "@/lib/api/error";

export const MAX_OPERATING_CFDI_BYTES = 1024 * 1024;
const CFDI = "http://www.sat.gob.mx/cfd/4";
const TFD = "http://www.sat.gob.mx/TimbreFiscalDigital";
const SCALE = BigInt(1000000);
const MAX_DB_CENTS = BigInt(2147483647);
interface Element { uri: string; name: string; attrs: Record<string, string>; children: Element[] }
export interface OperatingCfdiTax {
  code: "002" | "003"; factor: "Tasa" | "Cuota" | "Exento"; rate?: string; baseCents: number; amountCents: number;
}
export interface OperatingCfdiWithholding {
  code: "001" | "002"; amountCents: number; baseCents?: number; factor?: "Tasa"; rate?: string;
}
export interface OperatingCfdiPreview {
  uuid: string; version: "4.0"; invoiceType: "I"; fecha: string; folio?: string; serie?: string; currency: "MXN";
  emitter: { rfc: string; name: string }; receiver: { rfc: string; name: string };
  subtotalCents: number; taxCents: number; iepsCents: number; withheldTaxCents: number; totalCents: number;
  taxes: OperatingCfdiTax[];
  withholdings: OperatingCfdiWithholding[];
  concepts: { code: string; description: string; quantity: string; unitCode: string; unitValue: string;
    amountCents: number; taxObject: string; taxes: OperatingCfdiTax[]; withholdings: OperatingCfdiWithholding[] }[];
}
const reject = (message: string): never => { throw ApiError.badRequest(message); };
const attr = (node: Element, key: string) => {
  const value = node.attrs[key];
  if (!value?.trim()) reject(`El CFDI requiere el atributo ${key}.`);
  return value;
};
function children(node: Element, allowed: string[], uri = CFDI) {
  if (node.children.some(c => c.uri !== uri || !allowed.includes(c.name))) {
    reject("El CFDI contiene nodos, relaciones o complementos no soportados para gastos operativos.");
  }
}
function one(node: Element, name: string, required = true): Element | undefined {
  const matches = node.children.filter(c => c.name === name);
  if (matches.length > 1 || (required && matches.length !== 1)) reject(`El CFDI requiere un único nodo ${name}.`);
  return matches[0];
}
function decimal(value: string, label: string) {
  if (!/^\d{1,14}(?:\.\d{1,6})?$/.test(value)) reject(`El ${label} debe ser un decimal no negativo, sin exponentes y con máximo seis decimales.`);
  const [integer, fraction = ""] = value.split(".");
  return BigInt(integer) * SCALE + BigInt(fraction.padEnd(6, "0"));
}
function cents(value: string, label: string) {
  const amount = decimal(value, label);
  if (amount % BigInt(10000) !== BigInt(0)) reject(`El ${label} tiene fracciones de centavo no soportadas; no se redondea.`);
  const result = amount / BigInt(10000);
  if (result > MAX_DB_CENTS) reject(`El ${label} excede el importe máximo soportado.`);
  return Number(result);
}
function date(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value) || value.startsWith("0000")) reject("La fecha del CFDI o timbre no es válida.");
  const parsed = new Date(`${value}Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== value) reject("La fecha del CFDI o timbre no es válida.");
  return value;
}
export function normalizeCfdiRfc(value: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(normalized)) reject("El RFC del CFDI o de la empresa no tiene un formato válido.");
  return normalized;
}
function readXml(xml: string): Element {
  if (!xml || Buffer.byteLength(xml, "utf8") > MAX_OPERATING_CFDI_BYTES) reject("El XML está vacío o excede el tamaño máximo de 1 MB.");
  const stack: Element[] = [];
  let root: Element | undefined, count = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", () => reject("El archivo no es un XML válido y completo."));
  parser.on("doctype", () => reject("No se permiten DTD ni declaraciones de entidades en el XML."));
  parser.on("xmldecl", declaration => {
    if (declaration.version !== "1.0") reject("Solo se admiten documentos XML 1.0.");
    if (declaration.encoding && !/^utf-?8$/i.test(declaration.encoding)) reject("Solo se admiten XML con codificación UTF-8.");
  });
  parser.on("opentag", tag => {
    if (++count > 10000 || stack.length >= 24) reject("El XML excede los límites de estructura soportados.");
    const node: Element = { uri: tag.uri, name: tag.local, attrs: Object.create(null), children: [] };
    for (const attribute of Object.values(tag.attributes)) {
      if (!attribute.uri) node.attrs[attribute.local] = attribute.value;
      else if (attribute.uri !== "http://www.w3.org/2000/xmlns/"
        && !(attribute.uri === "http://www.w3.org/2001/XMLSchema-instance" && attribute.local === "schemaLocation")) {
        reject("El CFDI contiene atributos con namespaces no soportados.");
      }
    }
    if (stack.length) stack[stack.length - 1].children.push(node);
    else { if (root) reject("El XML debe contener un único comprobante."); root = node; }
    stack.push(node);
  });
  parser.on("closetag", () => { stack.pop(); });
  const text = (value: string) => { if (value.trim()) reject("El CFDI contiene texto fuera de los atributos fiscales soportados."); };
  parser.on("text", text); parser.on("cdata", text);
  try { parser.write(xml).close(); } catch (error) {
    if (isApiError(error)) throw error;
    reject("El archivo no es un XML válido y completo.");
  }
  if (!root || stack.length || root.uri !== CFDI || root.name !== "Comprobante") reject("Se requiere un comprobante CFDI 4.0 con namespace válido.");
  return root;
}
function readTax(node: Element, calculate: boolean): OperatingCfdiTax {
  children(node, []);
  const code = attr(node, "Impuesto");
  if (code !== "002" && code !== "003") reject("Solo se admite IVA (002) e IEPS (003) trasladado.");
  const baseCents = cents(attr(node, "Base"), "base del impuesto");
  if (!baseCents) reject("La base del impuesto debe ser positiva.");
  const factor = attr(node, "TipoFactor");
  if (factor === "Exento") {
    if (node.attrs.Importe !== undefined || node.attrs.TasaOCuota !== undefined) reject("El impuesto exento no debe declarar tasa o importe.");
    return { code, factor, baseCents, amountCents: 0 };
  }
  if (code === "002") {
    if (factor !== "Tasa") reject("Solo se admite IVA por tasa o exento.");
    const rateValue = decimal(attr(node, "TasaOCuota"), "tasa de IVA");
    if (![BigInt(0), BigInt(80000), BigInt(160000)].includes(rateValue)) reject("La tasa de IVA no está soportada; solo se admite 0%, 8% o 16%.");
    const rate = `0.${String(rateValue).padStart(6, "0")}`;
    const amountCents = cents(attr(node, "Importe"), "IVA trasladado");
    if (calculate && BigInt(amountCents) !== (BigInt(baseCents) * rateValue + SCALE / BigInt(2)) / SCALE) {
      reject("El importe del IVA no corresponde a su base y tasa.");
    }
    return { code: "002", factor: "Tasa", rate, baseCents, amountCents };
  }
  // IEPS ("003"): supports Tasa and Cuota
  if (factor !== "Tasa" && factor !== "Cuota") reject("El IEPS solo admite TipoFactor Tasa, Cuota o Exento.");
  const rateRaw = attr(node, "TasaOCuota");
  const rateValue = decimal(rateRaw, "tasa o cuota de IEPS");
  const amountCents = cents(attr(node, "Importe"), "IEPS trasladado");
  if (calculate && factor === "Tasa" && BigInt(amountCents) !== (BigInt(baseCents) * rateValue + SCALE / BigInt(2)) / SCALE) {
    reject("El importe del IEPS no corresponde a su base y tasa.");
  }
  return { code: "003", factor, rate: rateRaw, baseCents, amountCents };
}

function readConceptWithholding(node: Element): OperatingCfdiWithholding {
  children(node, []);
  const code = attr(node, "Impuesto");
  if (code !== "001" && code !== "002") reject("Solo se admiten retenciones de ISR (001) e IVA (002).");
  const baseCents = cents(attr(node, "Base"), "base de retención");
  if (!baseCents) reject("La base de retención debe ser positiva.");
  const factor = attr(node, "TipoFactor");
  if (factor !== "Tasa") reject("Las retenciones solo admiten TipoFactor Tasa.");
  const rateRaw = attr(node, "TasaOCuota");
  const rateValue = decimal(rateRaw, "tasa de retención");
  const amountCents = cents(attr(node, "Importe"), "importe retenido");
  if (BigInt(amountCents) !== (BigInt(baseCents) * rateValue + SCALE / BigInt(2)) / SCALE) {
    reject("El importe de la retención no corresponde a su base y tasa.");
  }
  return { code, factor: "Tasa", rate: rateRaw, baseCents, amountCents };
}

function readGlobalWithholding(node: Element): OperatingCfdiWithholding {
  children(node, []);
  const code = attr(node, "Impuesto");
  if (code !== "001" && code !== "002") reject("Solo se admiten retenciones globales de ISR (001) e IVA (002).");
  const amountCents = cents(attr(node, "Importe"), "importe retenido global");
  return { code, amountCents };
}

const key = (tax: OperatingCfdiTax) => `${tax.code}:${tax.factor}:${tax.rate ?? ""}`;

function parseTaxBlock(node: Element, calculate: boolean): { taxes: OperatingCfdiTax[]; withholdings: OperatingCfdiWithholding[] } {
  children(node, ["Traslados", "Retenciones"]);
  const transferGroup = one(node, "Traslados", false);
  const retGroup = one(node, "Retenciones", false);
  if (!transferGroup && !retGroup) reject("El bloque de impuestos está vacío.");

  let taxes: OperatingCfdiTax[] = [];
  if (transferGroup) {
    children(transferGroup, ["Traslado"]);
    if (!transferGroup.children.length) reject("El desglose de impuestos trasladados está vacío.");
    taxes = transferGroup.children.map(t => readTax(t, calculate));
    if (new Set(taxes.map(key)).size !== taxes.length) reject("El desglose de traslados contiene impuestos duplicados.");
  }

  let withholdings: OperatingCfdiWithholding[] = [];
  if (retGroup) {
    children(retGroup, ["Retencion"]);
    if (!retGroup.children.length) reject("El desglose de retenciones está vacío.");
    withholdings = retGroup.children.map(r => calculate ? readConceptWithholding(r) : readGlobalWithholding(r));
    if (!calculate && new Set(withholdings.map(w => w.code)).size !== withholdings.length) {
      reject("El desglose global de retenciones contiene impuestos duplicados.");
    }
  }

  return { taxes, withholdings };
}

/** Validación local y acotada: no consulta al SAT ni verifica firmas criptográficas. */
export function parseOperatingCfdi(xml: string, expectedReceiverRfc: string): OperatingCfdiPreview {
  const root = readXml(xml);
  if (attr(root, "Version") !== "4.0" || attr(root, "TipoDeComprobante") !== "I") reject("Solo se admite CFDI 4.0 de ingreso para el gasto operativo.");
  if (attr(root, "Moneda") !== "MXN") reject("Solo se admiten CFDI de gastos en MXN.");
  if (root.attrs.Descuento !== undefined) reject("Los descuentos requieren un tratamiento no soportado.");
  if (root.attrs.TipoCambio !== undefined && decimal(root.attrs.TipoCambio, "tipo de cambio") !== SCALE) reject("No se admite conversión de moneda para el gasto operativo.");
  children(root, ["Emisor", "Receptor", "Conceptos", "Impuestos", "Complemento"]);
  const issuer = one(root, "Emisor"), receiverNode = one(root, "Receptor");
  children(issuer, []); children(receiverNode, []);
  const emitter = { rfc: normalizeCfdiRfc(attr(issuer, "Rfc")), name: attr(issuer, "Nombre") };
  const receiver = { rfc: normalizeCfdiRfc(attr(receiverNode, "Rfc")), name: attr(receiverNode, "Nombre") };
  if (receiver.rfc !== normalizeCfdiRfc(expectedReceiverRfc)) reject("El RFC receptor del CFDI no corresponde a esta empresa.");
  const complement = one(root, "Complemento"); children(complement, ["TimbreFiscalDigital"], TFD);
  const stamp = one(complement, "TimbreFiscalDigital"); children(stamp, []);
  if (attr(stamp, "Version") !== "1.1") reject("Se requiere un timbre fiscal digital 1.1.");
  const uuid = attr(stamp, "UUID").toUpperCase();
  if (!/^[\dA-F]{8}-[\dA-F]{4}-[\dA-F]{4}-[\dA-F]{4}-[\dA-F]{12}$/.test(uuid) || !/[1-9A-F]/.test(uuid)) reject("El UUID del timbre fiscal no es válido.");
  date(attr(stamp, "FechaTimbrado")); normalizeCfdiRfc(attr(stamp, "RfcProvCertif"));
  if (!/^\d{20}$/.test(attr(stamp, "NoCertificadoSAT"))) reject("El certificado SAT del timbre no tiene un formato válido.");
  attr(stamp, "SelloSAT");
  if (attr(stamp, "SelloCFD") !== attr(root, "Sello")) reject("El sello declarado en el timbre no coincide con el del comprobante.");

  const conceptGroup = one(root, "Conceptos"); children(conceptGroup, ["Concepto"]);
  if (!conceptGroup.children.length) reject("El CFDI debe contener al menos un concepto.");
  const concepts = conceptGroup.children.map(concept => {
    children(concept, ["Impuestos"]);
    if (concept.attrs.Descuento !== undefined) reject("Los descuentos requieren un tratamiento no soportado.");
    const quantity = attr(concept, "Cantidad"), unitValue = attr(concept, "ValorUnitario");
    const quantityValue = decimal(quantity, "cantidad"), unitValue6 = decimal(unitValue, "valor unitario");
    const amountCents = cents(attr(concept, "Importe"), "importe del concepto");
    if (quantityValue <= BigInt(0) || unitValue6 <= BigInt(0) || !amountCents
      || quantityValue * unitValue6 !== BigInt(amountCents) * BigInt(10000) * SCALE) reject("La cantidad, valor unitario e importe del concepto no concilian exactamente.");
    const taxObject = attr(concept, "ObjetoImp"), taxNode = one(concept, "Impuestos", false);
    if (!["01", "02"].includes(taxObject)) reject("El objeto de impuesto requiere un desglose no soportado.");
    if ((taxObject === "01" && taxNode) || (taxObject === "02" && !taxNode)) reject("El objeto de impuesto y su desglose no coinciden.");
    const parsedTaxBlock = taxNode ? parseTaxBlock(taxNode, true) : { taxes: [], withholdings: [] };
    const { taxes, withholdings } = parsedTaxBlock;
    const conceptIepsCents = taxes.filter(t => t.code === "003").reduce((sum, t) => sum + t.amountCents, 0);
    for (const t of taxes) {
      const validBase = t.code === "002"
        ? (t.baseCents === amountCents || t.baseCents === amountCents + conceptIepsCents)
        : (t.baseCents === amountCents);
      if (!validBase) reject("La base del impuesto en el concepto no coincide con su importe.");
    }
    if (withholdings.some(w => w.baseCents !== amountCents)) {
      reject("La base de la retención en el concepto no coincide con su importe.");
    }
    return { code: attr(concept, "ClaveProdServ"), description: attr(concept, "Descripcion"), quantity,
      unitCode: attr(concept, "ClaveUnidad"), unitValue, amountCents, taxObject, taxes, withholdings };
  });
  const subtotalCents = cents(attr(root, "SubTotal"), "subtotal"), totalCents = cents(attr(root, "Total"), "total");
  if (!subtotalCents || concepts.reduce((sum, c) => sum + c.amountCents, 0) !== subtotalCents) reject("El subtotal no coincide con los conceptos del CFDI.");
  const grouped = new Map<string, OperatingCfdiTax>();
  for (const tax of concepts.flatMap(c => c.taxes)) {
    const previous = grouped.get(key(tax));
    grouped.set(key(tax), { ...tax, baseCents: tax.baseCents + (previous?.baseCents ?? 0), amountCents: tax.amountCents + (previous?.amountCents ?? 0) });
  }
  const groupedWithholdings = new Map<"001" | "002", number>();
  for (const w of concepts.flatMap(c => c.withholdings)) {
    groupedWithholdings.set(w.code, (groupedWithholdings.get(w.code) ?? 0) + w.amountCents);
  }
  const global = one(root, "Impuestos", false);
  const globalParsed = global ? parseTaxBlock(global, false) : { taxes: [], withholdings: [] };
  const { taxes, withholdings } = globalParsed;
  if (taxes.length !== grouped.size || taxes.some(t => {
    const expected = grouped.get(key(t));
    return !expected || t.baseCents !== expected.baseCents || t.amountCents !== expected.amountCents;
  })) reject("Los impuestos trasladados globales no coinciden con el desglose de los conceptos.");
  if (withholdings.length !== groupedWithholdings.size || withholdings.some(w => groupedWithholdings.get(w.code) !== w.amountCents)) {
    reject("Las retenciones globales no coinciden con el desglose de los conceptos.");
  }
  const taxCents = taxes.reduce((sum, t) => sum + t.amountCents, 0);
  const iepsCents = taxes.filter(t => t.code === "003").reduce((sum, t) => sum + t.amountCents, 0);
  const withheldTaxCents = withholdings.reduce((sum, w) => sum + w.amountCents, 0);
  const declaredTax = global?.attrs.TotalImpuestosTrasladados;
  if ((taxes.some(t => t.factor !== "Exento") && declaredTax === undefined)
    || (declaredTax !== undefined && cents(declaredTax, "total de impuestos trasladados") !== taxCents)) {
    reject("El total de impuestos trasladados no coincide con los traslados declarados.");
  }
  const declaredWithheld = global?.attrs.TotalImpuestosRetenidos;
  if ((withholdings.length > 0 && declaredWithheld === undefined)
    || (declaredWithheld !== undefined && cents(declaredWithheld, "total de impuestos retenidos") !== withheldTaxCents)) {
    reject("El total de impuestos retenidos no coincide con las retenciones declaradas.");
  }
  if (totalCents !== subtotalCents + taxCents - withheldTaxCents) reject("El total del CFDI no concilia con subtotal, traslados y retenciones.");
  return { uuid, version: "4.0", invoiceType: "I", fecha: date(attr(root, "Fecha")), folio: root.attrs.Folio,
    serie: root.attrs.Serie, currency: "MXN", emitter, receiver, subtotalCents, taxCents, iepsCents, withheldTaxCents, totalCents, taxes, withholdings, concepts };
}
