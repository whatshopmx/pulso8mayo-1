/**
 * WhatsApp Conversation State Manager
 *
 * Manages conversation states for workflow execution via WhatsApp
 */

import { db } from '@/lib/db';
import { eq, and, gt, lt, inArray } from 'drizzle-orm';
import { whatsappConversationStates } from '@/lib/db/schema';

const ACTIVE_STATUSES = ['ACTIVE', 'WAITING_EVIDENCE'] as const;

export interface ConversationState {
  id: string;
  userPhone: string;
  userId: string | null;
  workflowInstanceId: string | null;
  currentStepId: string | null;
  stepIndex: number | null;
  status: 'ACTIVE' | 'WAITING_EVIDENCE' | 'COMPLETED' | 'TIMEOUT' | 'CANCELLED';
  lastMessageAt: Date;
  expiresAt: Date | null;
  context: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export class ConversationStateManager {
  /**
   * Get active conversation state for a user
   */
  async getState(userPhone: string): Promise<ConversationState | null> {
    try {
      const state = await db.query.whatsappConversationStates.findFirst({
        where: and(
          eq(whatsappConversationStates.userPhone, userPhone),
          inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES]),
          gt(whatsappConversationStates.expiresAt, new Date())
        ),
        orderBy: (states, { desc }) => [desc(states.createdAt)],
      });

      if (!state) {
        return null;
      }

      return this.mapToConversationState(state);
    } catch (error) {
      console.error('[ConversationStateManager] Error getting state:', error);
      return null;
    }
  }

  /**
   * Create new conversation state
   */
  async createState(
    userPhone: string,
    userId: string,
    workflowInstanceId: string,
    options?: {
      currentStepId?: string | null;
      stepIndex?: number;
      initialStatus?: 'ACTIVE' | 'WAITING_EVIDENCE';
    }
  ): Promise<ConversationState> {
    try {
      // Expire any existing active states (both ACTIVE and WAITING_EVIDENCE)
      await db
        .update(whatsappConversationStates)
        .set({
          status: 'TIMEOUT',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(whatsappConversationStates.userPhone, userPhone),
            inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES])
          )
        );

      // Create new state with 2-hour expiration; default to WAITING_EVIDENCE so step 1 accepts photos
      const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2 hours

      const [state] = await db
        .insert(whatsappConversationStates)
        .values({
          userPhone,
          userId,
          workflowInstanceId,
          currentStepId: options?.currentStepId ?? null,
          stepIndex: options?.stepIndex ?? 0,
          status: options?.initialStatus ?? 'WAITING_EVIDENCE',
          expiresAt,
          lastMessageAt: new Date(),
        })
        .returning();

      return this.mapToConversationState(state);
    } catch (error) {
      console.error('[ConversationStateManager] Error creating state:', error);
      throw error;
    }
  }

  /**
   * Update ONLY the active conversation state (scoped by row id, never all rows for phone)
   */
  async updateState(
    userPhone: string,
    updates: Partial<ConversationState>
  ): Promise<void> {
    try {
      const targetId = updates.id ?? (await this.getState(userPhone))?.id;
      if (!targetId) {
        return;
      }

      const { id: _ignoredId, ...restUpdates } = updates;
      const updateData: any = {
        ...restUpdates,
        updatedAt: new Date(),
        // Refresh expiration time
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      };

      await db
        .update(whatsappConversationStates)
        .set(updateData)
        .where(eq(whatsappConversationStates.id, targetId));
    } catch (error) {
      console.error('[ConversationStateManager] Error updating state:', error);
      throw error;
    }
  }

  /**
   * Mark active state as completed
   */
  async completeState(userPhone: string): Promise<void> {
    try {
      await db
        .update(whatsappConversationStates)
        .set({
          status: 'COMPLETED',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(whatsappConversationStates.userPhone, userPhone),
            inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES])
          )
        );
    } catch (error) {
      console.error('[ConversationStateManager] Error completing state:', error);
      throw error;
    }
  }

  /**
   * Mark active state as cancelled
   */
  async cancelState(userPhone: string): Promise<void> {
    try {
      await db
        .update(whatsappConversationStates)
        .set({
          status: 'CANCELLED',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(whatsappConversationStates.userPhone, userPhone),
            inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES])
          )
        );
    } catch (error) {
      console.error('[ConversationStateManager] Error cancelling state:', error);
      throw error;
    }
  }

  /**
   * Expire active state (timeout)
   */
  async expireState(userPhone: string): Promise<void> {
    try {
      await db
        .update(whatsappConversationStates)
        .set({
          status: 'TIMEOUT',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(whatsappConversationStates.userPhone, userPhone),
            inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES])
          )
        );
    } catch (error) {
      console.error('[ConversationStateManager] Error expiring state:', error);
      throw error;
    }
  }

  /**
   * Clean up expired states (expiresAt < now)
   */
  async cleanupExpiredStates(): Promise<number> {
    try {
      const result = await db
        .update(whatsappConversationStates)
        .set({
          status: 'TIMEOUT',
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES]),
            lt(whatsappConversationStates.expiresAt, new Date())
          )
        );

      return result.rowCount || 0;
    } catch (error) {
      console.error('[ConversationStateManager] Error cleaning up expired states:', error);
      return 0;
    }
  }

  /**
   * Map database record to ConversationState interface
   */
  private mapToConversationState(record: any): ConversationState {
    return {
      id: record.id,
      userPhone: record.userPhone,
      userId: record.userId,
      workflowInstanceId: record.workflowInstanceId,
      currentStepId: record.currentStepId,
      stepIndex: record.stepIndex,
      status: record.status,
      lastMessageAt: record.lastMessageAt,
      expiresAt: record.expiresAt,
      context: record.context || {},
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}

// Singleton instance
export const conversationStateManager = new ConversationStateManager();
