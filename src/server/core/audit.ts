import { getDb, type AppDatabase } from '../../db/index.ts';
import { adminAuditLogs } from '../../db/schema.ts';

type DbExecutor = Pick<AppDatabase, 'insert'>;

export async function logAdminAction(
  params: {
    adminId: number;
    action: string;
    targetType: string;
    targetId: string;
    details?: Record<string, unknown>;
    ipAddress?: string | null;
  },
  tx?: DbExecutor
) {
  const executor = tx ?? getDb();
  await executor.insert(adminAuditLogs).values({
    adminId: params.adminId,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    detailsJson: params.details ?? {},
    ipAddress: params.ipAddress ?? null,
  });
}
