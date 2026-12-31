/**
 * CRM رعاية - Session guard for the platform admin.
 * Same rule as the admin dashboard: a signed-in user whose profiles.role = 'admin'.
 */

import { getSupabaseClient, isSupabaseConfigured, withTimeout } from './supabase.js?v=2';
import { CRM_CONFIG } from './config.js?v=2';

export function currentPagePath() {
  const path = window.location.pathname;
  return path.startsWith('/') ? path : `/${path}`;
}

export function goToLogin() {
  window.location.replace(`${CRM_CONFIG.loginPath}?redirect=${encodeURIComponent(currentPagePath())}`);
}

export async function getSessionUser() {
  if (!isSupabaseConfigured()) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await withTimeout(supabase.auth.getSession(), 10000);
  if (error) return null;
  return data?.session?.user || null;
}

/**
 * صلاحية الدخول للـCRM: المدير بكل حاجة، وأي موظف مسجل في crm_staff
 * بنشاط وصلاحياته. مفيش حساب موظف بيتعمل من هنا — الصفوف بس.
 */
export async function getCrmAccess() {
  const user = await getSessionUser();
  if (!user) return { user: null, profile: null, access: null, reason: 'no_session' };

  const supabase = getSupabaseClient();
  const { data, error } = await withTimeout(
    supabase.from('profiles').select('id, full_name, email, role, is_active').eq('id', user.id).maybeSingle(),
    12000
  );

  if (error) throw error;

  if (profileIsAdmin(data)) {
    return {
      user,
      profile: data,
      access: { isAdmin: true, role: 'admin', permissions: [], staffId: null },
      reason: null,
    };
  }

  let staff = null;
  try {
    const res = await withTimeout(
      supabase.from('crm_staff')
        .select('id, role, permissions, is_active')
        .eq('user_id', user.id)
        .maybeSingle(),
      12000
    );
    if (!res.error) staff = res.data;
  } catch {
    staff = null;
  }

  if (!staff || staff.is_active === false) {
    return { user, profile: data || null, access: null, reason: data ? 'not_staff' : 'not_staff' };
  }

  return {
    user,
    profile: data,
    access: {
      isAdmin: false,
      role: staff.role || 'viewer',
      permissions: Array.isArray(staff.permissions) ? staff.permissions : [],
      staffId: staff.id,
    },
    reason: null,
  };
}

export async function getAdminProfile() {
  const result = await getCrmAccess();
  if (!result.access) return { user: result.user, profile: result.profile, reason: result.reason };
  return { user: result.user, profile: result.profile, reason: null, access: result.access };
}

export function profileIsAdmin(profile) {
  return Boolean(profile && profile.role === 'admin' && profile.is_active !== false);
}

export async function signOut() {
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseClient();
  await supabase.auth.signOut().catch(() => {});
}
