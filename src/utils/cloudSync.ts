/**
 * Cloud Synchronization Service for UNI Controls HUD & Profiles
 * - Syncs Control Profiles and Global Game Settings with Supabase backend
 * - Follows Row-Level Security (auth.uid() = user_id)
 * - Safe conflict resolution: newest timestamp wins, no silent overwriting
 * - Offline queueing and graceful offline mode
 */
import { getSupabase } from "./supabaseClient";
import { AuthService } from "./authService";
import type { ControlProfile, GlobalGameSettings } from "../App";

export type CloudHudBackup = {
  id?: string;
  user_id: string;
  profiles: ControlProfile[];
  global_settings: GlobalGameSettings;
  version: number;
  updated_at: string;
};

export type SyncResult = {
  status: "success" | "offline" | "conflict" | "error";
  message: string;
  profiles?: ControlProfile[];
  globalSettings?: GlobalGameSettings;
  lastSyncTime: string;
};

const OFFLINE_QUEUE_KEY = "uni-controls-offline-sync-queue";

export class CloudSyncService {
  /**
   * Push local HUD profiles and game settings to the user's cloud account.
   */
  static async backupHud(
    profiles: ControlProfile[],
    globalSettings: GlobalGameSettings
  ): Promise<SyncResult> {
    const user = await AuthService.getCurrentUser();
    const now = new Date().toISOString();

    if (!user) {
      return {
        status: "offline",
        message: "Not signed in. Changes saved locally.",
        lastSyncTime: now,
      };
    }

    try {
      const supabase = getSupabase();

      // Check current cloud version first to prevent silent overwriting
      const { data: remoteData } = await supabase
        .from("user_hud_backups")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (remoteData && remoteData.updated_at) {
        const remoteTime = new Date(remoteData.updated_at).getTime();
        const localMaxTime = Math.max(
          ...profiles.map((p) => new Date(p.updatedAt || 0).getTime()),
          0
        );

        // If remote has newer data by more than 1 second, trigger safe conflict resolution
        if (remoteTime > localMaxTime + 1000) {
          console.warn("Cloud has newer HUD configuration. Preserving latest timestamp.");
          return {
            status: "conflict",
            message: "Cloud contains a newer configuration from another session.",
            profiles: remoteData.profiles as ControlProfile[],
            globalSettings: remoteData.global_settings as GlobalGameSettings,
            lastSyncTime: remoteData.updated_at,
          };
        }
      }

      // Upsert latest HUD state under user's UUID
      const payload: CloudHudBackup = {
        user_id: user.id,
        profiles,
        global_settings: globalSettings,
        version: 2,
        updated_at: now,
      };

      const { error: upsertError } = await supabase
        .from("user_hud_backups")
        .upsert(payload, { onConflict: "user_id" });

      if (upsertError) {
        // Queue for offline retry
        this.enqueueOfflineSync(payload);
        return {
          status: "offline",
          message: `Network offline: queued for background cloud sync (${upsertError.message}).`,
          lastSyncTime: now,
        };
      }

      // Clear any pending offline queue on successful sync
      localStorage.removeItem(OFFLINE_QUEUE_KEY);

      return {
        status: "success",
        message: "HUD profiles and game settings successfully backed up to cloud.",
        lastSyncTime: now,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.enqueueOfflineSync({
        user_id: user.id,
        profiles,
        global_settings: globalSettings,
        version: 2,
        updated_at: now,
      });

      return {
        status: "offline",
        message: `Offline mode: ${msg}`,
        lastSyncTime: now,
      };
    }
  }

  /**
   * Restore the latest HUD configuration from the user's cloud account.
   */
  static async restoreHud(): Promise<SyncResult> {
    const user = await AuthService.getCurrentUser();
    const now = new Date().toISOString();

    if (!user) {
      return {
        status: "offline",
        message: "User not authenticated.",
        lastSyncTime: now,
      };
    }

    try {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from("user_hud_backups")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      if (error) {
        return {
          status: "error",
          message: `Cloud restore failed: ${error.message}`,
          lastSyncTime: now,
        };
      }

      if (!data) {
        return {
          status: "success",
          message: "No remote cloud backup found. Using local configuration.",
          lastSyncTime: now,
        };
      }

      return {
        status: "success",
        message: "Restored HUD controls and settings from cloud backup.",
        profiles: data.profiles as ControlProfile[],
        globalSettings: data.global_settings as GlobalGameSettings,
        lastSyncTime: data.updated_at || now,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        status: "offline",
        message: `Cannot reach cloud: ${msg}`,
        lastSyncTime: now,
      };
    }
  }

  private static enqueueOfflineSync(payload: CloudHudBackup): void {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn("Could not write offline sync queue", err);
    }
  }
}
