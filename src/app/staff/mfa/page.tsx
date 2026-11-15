import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
// TOTP was removed (owner decision 2026-11-15). Old links land on the dashboard,
// which re-checks the staff session and role on the server.
export default function StaffMfaPage() { redirect('/admin'); }
