export type ProductResult = { error?: string; message?: string };
export type RegistrationContext = {
  offering_id: string; terms_id: string; full_name: string; enabled: boolean; open: boolean; remaining: number;
  terms: { course_title: string; price_halalas: number; currency: string; starts_at: string; ends_at: string; completion_requirements: string; attendance_threshold_bps: number };
  policy: { id: string; title: string; body: string } | null;
  legal: { privacy: { id: string; version: number; title: string } | null; terms: { id: string; version: number; title: string } | null };
  enrollment: { id: string; status: string } | null;
};
export type LearningMaterial = { id: string; title: string; body: string; url: string; published: boolean; available_from: string; available_until: string | null; version: number };
export type LearningWorkspace = {
  can_edit: boolean; materials: LearningMaterial[];
  sessions: Array<{ id: string; title: string; starts_at: string; ends_at: string; version: number }>;
  learners: Array<{ id: string; full_name: string }>;
  attendance: Array<{ enrollment_id: string; session_id: string; attended_seconds: number; scheduled_seconds: number; version: number; needs_review: boolean; meets_threshold: boolean; intervals: Array<{ start: number; end: number }> }>;
};
