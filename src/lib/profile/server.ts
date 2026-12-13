import 'server-only';

export type ProfileRole = { name: string; label: string; description: string };
export type ProfilePermission = { key: string; label: string; description: string; group: string };
export type TrainerRevision = { id: string; display_name: string; specialty: string; bio: string; submitted_at?: string; reason?: string | null; reviewed_at?: string | null };
export type OwnProfile = {
  user: { user_id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string };
  roles: ProfileRole[];
  permissions: ProfilePermission[];
  is_staff: boolean;
  learner: { active: number; completed: number; cancelled: number; certificates: number };
  trainer: null | {
    assigned_offerings: number;
    profile: { id: string; display_name: string; specialty: string; bio: string; active: boolean; version: number; status: 'approved' | 'pending' | 'returned' };
    pending: TrainerRevision | null;
    returned: (TrainerRevision & { reason: string | null }) | null;
  };
  recent_actions: Array<{ action: string; created_at: string; reason: string | null }>;
};

/** Contract check for the profile_read result; anything else is a failure, never a half-rendered page. */
export function parseOwnProfile(value: unknown): OwnProfile | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const user = v.user as Record<string, unknown> | undefined;
  if (!user || typeof user.user_id !== 'string' || typeof user.created_at !== 'string' || !Array.isArray(v.roles) || !Array.isArray(v.permissions)
    || !v.learner || typeof v.learner !== 'object' || !Array.isArray(v.recent_actions) || typeof v.is_staff !== 'boolean') return null;
  return v as unknown as OwnProfile;
}
