import { redirect } from "next/navigation";

export default function ScheduleBuilderRedirectPage() {
  redirect("/dashboard/labor/shifts");
}
