import { http } from "@/lib/httpClient";

/** Full JSON backup returned by GET /api/admin/settings/export-data. */
export type DatabaseBackup = {
  exported_at: string;
  [table: string]: unknown;
};

type ExportResult = { success: boolean; data: DatabaseBackup };
type ResetResult = { success: boolean; message: string; data?: { mode: "seed" | "truncate" } };

export const adminSettingsApi = {
  /** Download every table as a JSON backup object. */
  async exportData(): Promise<DatabaseBackup> {
    const res = await http.get<ExportResult>("/api/admin/settings/export-data");
    return res.data;
  },

  /** Restore the database to the demo seed data. Irreversible. */
  async resetDatabase(): Promise<string> {
    const res = await http.post<ResetResult>("/api/admin/settings/reset-database", {
      confirmation: "CONFIRM_RESET",
    });
    return res.message;
  },
};
