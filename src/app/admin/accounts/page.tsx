import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { parseAccountSearch, type AccountSearchParams } from '@/lib/access/account-search';
import { userSearchHref } from '@/lib/admin-users/input';
export const metadata = { title: 'المستخدمون' };
// The team page moved into the full users section (package 8, part 2). Old links and bookmarks keep working.
export default async function AccountsPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  await requireStaff('users.view');
  const { q } = parseAccountSearch(await searchParams);
  redirect(userSearchHref({ q, kind: 'staff' }));
}
