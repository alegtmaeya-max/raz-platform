import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseFileList, type FileItem } from './file-types';

// Visible files only: the database applies the same rules as the storage read policy.
export async function listFiles(db: SupabaseClient, purpose: 'material' | 'submission', parent: string): Promise<FileItem[]> {
  const { data, error } = await db.rpc('file_list', { purpose, parent });
  if (error) return [];
  return parseFileList(data);
}
