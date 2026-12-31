/**
 * CRM رعاية - طبقة البيانات: قراءة وكتابة مع تسجيل كل تغيير.
 */

import { getSupabaseClient, withTimeout } from './supabase.js?v=2';

export const TABLES = {
  profiles: 'profiles',
  nurses: 'nurse_profiles',
  physios: 'physiotherapist_profiles',
  nurseDocs: 'nurse_documents',
  physioDocs: 'physiotherapist_documents',
  contracts: 'nurse_contracts',
  bookings: 'bookings',
  availability: 'nurse_availability',
  audit: 'crm_audit_log',
};

async function selectWithGender(supabase, table, columns) {
  const first = await supabase.from(table).select(columns);
  if (!first.error) return first;
  if (!/gender/i.test(String(first.error.message || ''))) return first;
  const fallback = columns.split(',').map((c) => c.trim()).filter((c) => c !== 'gender').join(', ');
  return supabase.from(table).select(fallback);
}

export async function loadAll(supabase) {
  const [profilesRes, nursesRes, physiosRes, nurseDocsRes, physioDocsRes, contractsRes, bookingsRes, availRes] = await withTimeout(
    Promise.all([
      supabase.from(TABLES.profiles)
        .select('id, full_name, phone, email, role, governorate, city, is_active, suspended_at, created_at, updated_at')
        .in('role', ['nurse', 'physiotherapist'])
        .order('created_at', { ascending: true }),
      selectWithGender(supabase, TABLES.nurses,
        'id, user_id, governorate, city, specialization, verification_status, verified, is_active, contract_status, visit_price, experience_years, license_number, qualifications, rejection_reason, archived_at, gender, commission_rate'),
      selectWithGender(supabase, TABLES.physios,
        'id, user_id, governorate, city, specialization, verification_status, verified, is_active, accepting_bookings, contract_status, session_price, experience_years, license_number, qualifications, rejection_reason, archived_at, updated_at, gender, commission_rate'),
      supabase.from(TABLES.nurseDocs).select('id, nurse_id, document_type, review_status, storage_path, created_at, rejection_reason'),
      supabase.from(TABLES.physioDocs).select('id, physio_id, document_type, review_status, storage_path, created_at, rejection_reason'),
      supabase.from(TABLES.contracts).select('id, nurse_id, nurse_user_id, storage_path, file_name, status, rejection_reason, created_at'),
      supabase.from(TABLES.bookings)
        .select('id, patient_id, nurse_id, physio_id, provider_type, status, governorate, city, visit_date, start_time, price, total_price, created_at, payment_status, commission_rate, commission_amount, nurse_net_amount')
        .order('created_at', { ascending: false })
        .limit(2000),
      supabase.from(TABLES.availability).select('id, nurse_id, day_of_week, start_time, end_time, is_available').limit(2000),
    ]),
    25000
  );

  const results = { profiles: profilesRes, nurses: nursesRes, physios: physiosRes, nurseDocs: nurseDocsRes, physioDocs: physioDocsRes, bookings: bookingsRes, availability: availRes };
  const errors = Object.entries(results).filter(([, res]) => res.error).map(([key, res]) => `${key}: ${res.error.message || res.error}`);
  if (errors.length === Object.keys(results).length) throw new Error(errors[0]);

  return {
    profiles: profilesRes.data || [],
    nurses: nursesRes.data || [],
    physios: physiosRes.data || [],
    nurseDocs: nurseDocsRes.data || [],
    physioDocs: physioDocsRes.data || [],
    contracts: contractsRes.error ? [] : (contractsRes.data || []),
    bookings: bookingsRes.data || [],
    availability: availRes.data || [],
    partialErrors: errors,
  };
}

export async function loadLiveStatus(supabase) {
  const res = await supabase.from('provider_live_status').select('user_id, is_available, note, updated_at');
  if (res.error) return [];
  return res.data || [];
}

export async function saveLiveStatus(supabase, userId, isAvailable, actorId, note = null) {
  const { error } = await supabase.from('provider_live_status').upsert({
    user_id: userId,
    is_available: isAvailable,
    note,
    updated_by: actorId || null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function saveCommission(supabase, role, rowId, rate) {
  const table = role === 'physiotherapist' ? TABLES.physios : TABLES.nurses;
  const { error } = await supabase.from(table).update({ commission_rate: rate }).eq('id', rowId);
  if (error) throw error;
}

export async function loadPatients(supabase) {
  const res = await supabase.from('profiles')
    .select('id, full_name, phone, email, governorate, city, is_active, suspended_at, created_at')
    .eq('role', 'patient')
    .order('created_at', { ascending: false })
    .limit(2000);
  if (res.error) throw res.error;
  return res.data || [];
}

export async function loadSetting(supabase, key, fallback = null) {
  const res = await supabase.from('crm_settings').select('value').eq('key', key).maybeSingle();
  if (res.error) return fallback;
  return res.data ? res.data.value : fallback;
}

export async function saveSetting(supabase, key, value, actorId) {
  const { error } = await supabase.from('crm_settings').upsert({
    key,
    value,
    updated_by: actorId || null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function loadAudit(supabase, limit = 200) {
  const res = await supabase.from(TABLES.audit)
    .select('id, actor_id, actor_name, action, entity, entity_id, entity_label, details, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (res.error) throw res.error;
  return res.data || [];
}

/** كل كتابة من الـCRM بتتسجل هنا: مين عملها، إمتى، وإيه اللي اتغير. */
export async function logAudit(supabase, actor, entry) {
  const row = {
    actor_id: actor?.id || null,
    actor_name: actor?.full_name || actor?.email || 'مدير',
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entityId || null,
    entity_label: entry.entityLabel || null,
    details: entry.details || {},
  };
  const { error } = await supabase.from(TABLES.audit).insert(row);
  if (error) throw error;
  return row;
}

export async function updateNurse(supabase, id, patch) {
  const { error } = await supabase.from(TABLES.nurses).update(patch).eq('id', id);
  if (error) throw error;
}

export async function updatePhysio(supabase, id, patch) {
  const { error } = await supabase.from(TABLES.physios).update(patch).eq('id', id);
  if (error) throw error;
}

export async function updateProfile(supabase, id, patch) {
  const { error } = await supabase.from(TABLES.profiles).update(patch).eq('id', id);
  if (error) throw error;
}

export async function reviewNurseDoc(supabase, id, status, reason, actorId) {
  const { error } = await supabase.from(TABLES.nurseDocs)
    .update({ review_status: status, rejection_reason: reason || null, reviewed_by: actorId, reviewed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function reviewPhysioDoc(supabase, id, status, reason, actorId) {
  const { error } = await supabase.from(TABLES.physioDocs)
    .update({ review_status: status, rejection_reason: reason || null, reviewed_by: actorId, reviewed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

/** تصدير CSV بترميز UTF-8 مع BOM عشان يفتح عربي في Excel. */
export function downloadCsv(filename, rows) {
  if (!rows || !rows.length) return false;
  const headers = Object.keys(rows[0]);
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.join(','), ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}


/* ------------------------------------------------------------------ *
 * مستندات: كل ملف بيتفتح من مكانه في التخزين الخاص برابط مؤقت،
 * من غير أي نسخ للملف ولا مشاركة عامة.
 * ------------------------------------------------------------------ */

/** رابط مؤقت (ساعة) لفتح مستند من الـbucket الخاص — بيتبني بجلسة الأدمن. */
export async function signDocUrl(supabase, path, expiresIn = 3600) {
  const clean = String(path || '').replace(/^\/+/, '');
  if (!clean) throw new Error('مفيش ملف متسجل على المستند ده');
  const { data, error } = await supabase.storage.from('private-docs').createSignedUrl(clean, expiresIn);
  if (error) throw error;
  if (!data || !data.signedUrl) throw new Error('التخزين مرجّعش رابط للملف ده');
  return data.signedUrl;
}

/** قايمة ملفات جوه مجلد في التخزين الخاص (الأدمن ليه صلاحية يشوف الكل). */
export async function listBucketFolder(supabase, folder = '', limit = 200) {
  const { data, error } = await supabase.storage.from('private-docs').list(folder, {
    limit,
    sortBy: { column: 'name', order: 'asc' },
  });
  if (error) throw error;
  return data || [];
}

/**
 * قنوات التواصل الحقيقية للمنصة: بتتقرأ من ملف إعدادات المنصة نفسه
 * (docs/js/config.js) في كل تحميل، فمش نسخة ثابتة جوه الـCRM.
 */
export async function loadPlatformContact(platformUrl) {
  const contact = {
    phone: '', whatsapp: '', email: '', hours: '', facebook: '', instagram: '', siteUrl: '',
    source: '', loadedAt: null, error: '',
  };
  try {
    const url = `${platformUrl}js/config.js?cb=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const pick = (re) => {
      const m = re.exec(text);
      return m ? String(m[1]).trim() : '';
    };
    contact.phone = pick(/support:\s*\{[\s\S]{0,400}?phone:\s*'([^']+)'/);
    contact.whatsapp = pick(/support:\s*\{[\s\S]{0,400}?whatsapp:\s*'([^']+)'/);
    contact.hours = pick(/hoursAr:\s*'([^']+)'/);
    contact.email = pick(/supportEmail:\s*'([^']+)'/);
    contact.facebook = pick(/facebook:\s*'([^']+)'/);
    contact.instagram = pick(/instagram:\s*'([^']+)'/);
    contact.siteUrl = pick(/siteUrl:\s*'([^']+)'/);
    contact.source = url;
    contact.loadedAt = new Date().toISOString();
  } catch (err) {
    contact.error = err && err.message ? err.message : String(err);
  }
  return contact;
}

/** إعدادات المنصة اللي بنستخدمها هنا (أرقام الدفع ونطاق الخدمة). */
export async function loadPlatformSettings(supabase, keys = ['payment_methods', 'service_coverage', 'commission_rate', 'platform_commission']) {
  try {
    const res = await supabase.from('platform_settings').select('key, value').in('key', keys);
    if (res.error) return {};
    const out = {};
    for (const row of res.data || []) out[row.key] = row.value;
    return out;
  } catch {
    return {};
  }
}


/** أوقات الزيارة الحقيقية: الحضور والانتهاء بيتسجلوا في visit_codes لحظة الكود. */
export async function loadVisitTimes(supabase) {
  const res = await supabase.from('visit_codes')
    .select('booking_id, code_type, used_at, is_used')
    .eq('is_used', true)
    .limit(4000);
  if (res.error) return [];
  return res.data || [];
}

/** فريق العمل في الـCRM — جدول مستقل، مش بيتلمس منه أي حساب. */
export async function loadStaff(supabase) {
  const res = await supabase.from('crm_staff')
    .select('id, user_id, full_name, email, phone, role, permissions, is_active, note, created_at, updated_at')
    .order('created_at', { ascending: true });
  if (res.error) throw res.error;
  return res.data || [];
}

export async function loadStaffCandidates(supabase) {
  const res = await supabase.from('profiles')
    .select('id, full_name, email, phone, role, is_active')
    .neq('role', 'admin')
    .order('full_name', { ascending: true })
    .limit(500);
  if (res.error) throw res.error;
  return res.data || [];
}

export async function saveStaff(supabase, row) {
  const payload = {
    user_id: row.user_id,
    full_name: row.full_name || null,
    email: row.email || null,
    phone: row.phone || null,
    role: row.role || 'viewer',
    permissions: row.permissions || [],
    is_active: row.is_active !== false,
    note: row.note || null,
    updated_at: new Date().toISOString(),
  };
  if (row.id) {
    const { error } = await supabase.from('crm_staff').update(payload).eq('id', row.id);
    if (error) throw error;
    return row.id;
  }
  payload.created_by = row.created_by || null;
  const { data, error } = await supabase.from('crm_staff').insert(payload).select('id').single();
  if (error) throw error;
  return data?.id || null;
}

export async function deleteStaff(supabase, id) {
  const { error } = await supabase.from('crm_staff').delete().eq('id', id);
  if (error) throw error;
}
