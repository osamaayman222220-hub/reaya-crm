/**
 * CRM رعاية - الشاشة الرئيسية.
 * كل محافظة لوحدها، وجوّه كل محافظة: الممرضين / الممرضات / العلاج الطبيعي.
 * وكل حاجة بتتقرأ وتتكتب على قاعدة البيانات، وكل كتابة بتتسجل في سجل التغييرات.
 */

import { getSupabaseClient } from './supabase.js?v=2';
import { escapeHtml, formatEGP, formatDate, formatNumber, phoneInfo, showToast } from './app.js?v=9';
import {
  ROLE_LABELS,
  VERIFICATION_STATUS,
  CONTRACT_STATUS,
  DOCUMENT_LABELS,
  DOC_REVIEW_LABELS,
  CRM_CONFIG,
} from './config.js?v=2';
import {
  loadAll, loadAudit, loadPatients, loadSetting, saveSetting, logAudit,
  updateNurse, updatePhysio, updateProfile, reviewNurseDoc, reviewPhysioDoc, downloadCsv,
  signDocUrl, listBucketFolder, loadPlatformContact, loadPlatformSettings,
  loadVisitTimes, loadStaff, loadStaffCandidates, saveStaff, deleteStaff, saveCommission,
} from './data.js?v=8';

const UNASSIGNED_KEY = '__unassigned__';
const STATUS_ORDER = { approved: 0, pending: 1, rejected: 2, suspended: 3, none: 4, no_profile: 5 };

const SECTIONS = [
  { key: 'all', label: 'الكل' },
  { key: 'male', label: 'الممرضين' },
  { key: 'female', label: 'الممرضات' },
  { key: 'physio', label: 'العلاج الطبيعي' },
  { key: 'unknown', label: 'جنس غير مسجل' },
];

const GENDER_LABELS = {
  male: { ar: 'ذكر', cls: 'gender-male' },
  female: { ar: 'أنثى', cls: 'gender-female' },
};

const VIEWS = [
  { key: 'nursing', label: 'التمريض', icon: '🩺' },
  { key: 'physio', label: 'العلاج الطبيعي', icon: '🦵' },
  { key: 'providers', label: 'المقدّمون', icon: '🗺️' },
  { key: 'patients', label: 'المرضى', icon: '🧑‍🤝‍🧑' },
  { key: 'revenue', label: 'الإيرادات', icon: '💰' },
  { key: 'documents', label: 'المستندات', icon: '📄' },
  { key: 'contact', label: 'قنوات التواصل', icon: '📞' },
  { key: 'coverage', label: 'الطلبات والتغطية', icon: '📈' },
  { key: 'availability', label: 'التوفر', icon: '🗓️' },
  { key: 'quality', label: 'جودة البيانات', icon: '⚠️' },
  { key: 'audit', label: 'سجل التغييرات', icon: '🧾' },
];

const PERMISSIONS = [
  { key: 'view.nursing', label: 'شاشة التمريض' },
  { key: 'view.physio', label: 'شاشة العلاج الطبيعي' },
  { key: 'view.providers', label: 'شاشة المقدّمين بالمحافظة' },
  { key: 'view.patients', label: 'شاشة المرضى' },
  { key: 'view.revenue', label: 'شاشة الإيرادات' },
  { key: 'view.documents', label: 'المستندات وفتح الملفات' },
  { key: 'view.coverage', label: 'الطلبات والتغطية' },
  { key: 'view.availability', label: 'شاشة التوفر' },
  { key: 'view.quality', label: 'جودة البيانات' },
  { key: 'view.audit', label: 'سجل التغييرات' },
  { key: 'view.contact', label: 'قنوات التواصل' },
  { key: 'act.doc.review', label: 'اعتماد أو رفض المستندات' },
  { key: 'act.provider.edit', label: 'تعديل بيانات المقدّمين' },
  { key: 'act.availability.set', label: 'تغيير حالة التوفر' },
  { key: 'act.commission.set', label: 'تحديد نسبة عمولة لمقدم' },
  { key: 'act.export', label: 'تصدير Excel' },
];

const ALL_VIEWS = PERMISSIONS.filter((p) => p.key.startsWith('view.')).map((p) => p.key);

const STAFF_ROLES = {
  manager: {
    label: 'مدير تشغيل',
    permissions: [...ALL_VIEWS, 'act.doc.review', 'act.provider.edit', 'act.availability.set', 'act.commission.set', 'act.export'],
  },
  documents: {
    label: 'مراجع مستندات',
    permissions: ['view.documents', 'view.providers', 'view.nursing', 'view.physio', 'act.doc.review'],
  },
  finance: {
    label: 'مالي',
    permissions: ['view.revenue', 'view.providers', 'view.nursing', 'view.physio', 'view.contact', 'act.export', 'act.commission.set'],
  },
  support: {
    label: 'دعم عملاء',
    permissions: ['view.providers', 'view.nursing', 'view.physio', 'view.patients', 'view.availability', 'view.contact', 'act.availability.set'],
  },
  viewer: { label: 'مشاهدة فقط', permissions: [...ALL_VIEWS] },
};

const VIEW_PERMISSION = {
  nursing: 'view.nursing', physio: 'view.physio', providers: 'view.providers', patients: 'view.patients',
  revenue: 'view.revenue', documents: 'view.documents', coverage: 'view.coverage', availability: 'view.availability',
  quality: 'view.quality', audit: 'view.audit', contact: 'view.contact', staff: 'staff.manage',
};

const DEFAULT_PINNED = ['الغربية', 'الفيوم', 'الدقهلية', 'بني سويف', 'البحيرة'];

const CANONICAL_GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'الدقهلية', 'الشرقية', 'الغربية', 'المنوفية', 'القليوبية',
  'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء',
  'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر',
  'الوادي الجديد', 'مطروح',
];

function govKey(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  return s.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
}

const CANON_BY_KEY = new Map(CANONICAL_GOVERNORATES.map((name) => [govKey(name), name]));

function govDisplayName(raw) {
  const key = govKey(raw);
  if (!key) return '';
  return CANON_BY_KEY.get(key) || String(raw).trim();
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows || []) {
    if (!map.has(row[key])) map.set(row[key], []);
    map.get(row[key]).push(row);
  }
  return map;
}

function docKind(path) {
  const value = String(path || '').toLowerCase();
  if (/\.(png|jpe?g|webp|gif|bmp|avif)$/.test(value)) return 'image';
  if (/\.pdf$/.test(value)) return 'pdf';
  return 'file';
}

/** أي نوع مستند جديد يكتبه الموقع بيظهر هنا باسمه، مش لازم يكون في القايمة. */
function docLabelOf(type) {
  if (!type) return 'مستند';
  return DOCUMENT_LABELS[type] || String(type).replace(/[_-]+/g, ' ');
}

function documentSummary(rows) {
  const list = (rows || []).map((doc) => ({
    id: doc.id,
    type: doc.document_type,
    label: docLabelOf(doc.document_type),
    status: doc.review_status || 'pending',
    createdAt: doc.created_at,
    path: doc.storage_path || '',
    kind: docKind(doc.storage_path),
  }));
  return {
    list,
    total: list.length,
    approved: list.filter((d) => d.status === 'approved').length,
    pending: list.filter((d) => d.status === 'pending').length,
    rejected: list.filter((d) => d.status === 'rejected').length,
  };
}

function buildProviders(data) {
  const nurseByUser = new Map(data.nurses.map((row) => [row.user_id, row]));
  const physioByUser = new Map(data.physios.map((row) => [row.user_id, row]));
  const nurseDocsById = groupBy(data.nurseDocs, 'nurse_id');
  const physioDocsById = groupBy(data.physioDocs, 'physio_id');
  const contractsByNurse = groupBy(data.contracts || [], 'nurse_id');

  return data.profiles.map((profile) => {
    const isPhysio = profile.role === 'physiotherapist';
    const row = isPhysio ? physioByUser.get(profile.id) : nurseByUser.get(profile.id);
    const contractRows = isPhysio ? [] : (contractsByNurse.get(row?.id) || []).map((c) => ({
      id: c.id,
      document_type: 'contract',
      review_status: c.status || 'pending',
      storage_path: c.storage_path,
      created_at: c.created_at,
    }));
    const docs = isPhysio
      ? documentSummary(physioDocsById.get(row?.id))
      : documentSummary([...(nurseDocsById.get(row?.id) || []), ...contractRows]);
    const governorate = firstNonEmpty(profile.governorate, row?.governorate);
    const city = firstNonEmpty(profile.city, row?.city);
    const statusKey = row ? (VERIFICATION_STATUS[row.verification_status] ? row.verification_status : 'none') : 'no_profile';
    const rawGender = String(row?.gender || '').toLowerCase();
    const gender = rawGender === 'male' || rawGender === 'female' ? rawGender : null;

    return {
      id: profile.id,
      rowId: row?.id || null,
      userId: profile.id,
      commissionRate: row && row.commission_rate !== null && row.commission_rate !== undefined ? Number(row.commission_rate) : null,
      name: profile.full_name || '(بدون اسم)',
      role: profile.role,
      gender,
      phone: profile.phone || '',
      email: profile.email || '',
      governorate,
      govKey: govKey(governorate),
      city,
      statusKey,
      status: VERIFICATION_STATUS[statusKey],
      contractKey: row?.contract_status || '',
      contractLabel: CONTRACT_STATUS[row?.contract_status] || '—',
      price: isPhysio ? (row?.session_price ?? null) : (row?.visit_price ?? null),
      specialization: row?.specialization || '',
      experienceYears: row?.experience_years,
      licenseNumber: row?.license_number || '',
      rejectionReason: row?.rejection_reason || '',
      archived: Boolean(row?.archived_at),
      providerActive: row?.is_active,
      accepting: row?.accepting_bookings,
      accountActive: profile.is_active !== false && !profile.suspended_at,
      hasProfile: Boolean(row),
      joinedAt: profile.created_at,
      docs,
    };
  });
}

function sectionOf(provider) {
  if (provider.role === 'physiotherapist') return 'physio';
  if (provider.gender === 'male') return 'male';
  if (provider.gender === 'female') return 'female';
  return 'unknown';
}

function countSections(providers) {
  const counts = { all: providers.length, male: 0, female: 0, physio: 0, unknown: 0 };
  for (const provider of providers) counts[sectionOf(provider)] += 1;
  return counts;
}

function groupProviders(providers) {
  const groups = new Map();
  for (const provider of providers) {
    const key = provider.govKey || UNASSIGNED_KEY;
    if (!groups.has(key)) groups.set(key, { key, name: provider.govKey ? govDisplayName(provider.governorate) : 'بدون محافظة', providers: [] });
    groups.get(key).providers.push(provider);
  }
  const list = [...groups.values()];
  for (const group of list) {
    group.providers.sort((a, b) => {
      const byStatus = (STATUS_ORDER[a.statusKey] ?? 9) - (STATUS_ORDER[b.statusKey] ?? 9);
      return byStatus !== 0 ? byStatus : a.name.localeCompare(b.name, 'ar');
    });
    group.counts = countSections(group.providers);
    group.counts.approved = group.providers.filter((p) => p.statusKey === 'approved').length;
    group.counts.pending = group.providers.filter((p) => p.statusKey === 'pending').length;
    group.counts.rejected = group.providers.filter((p) => p.statusKey === 'rejected').length;
    group.counts.suspended = group.providers.filter((p) => p.statusKey === 'suspended').length;
    group.counts.pendingDocs = group.providers.reduce((sum, p) => sum + p.docs.pending, 0);
    group.counts.cities = new Set(group.providers.map((p) => p.city).filter(Boolean)).size;
    group.counts.active = group.providers.filter((p) => p.providerActive !== false).length;
  }
  const assigned = list.filter((g) => g.key !== UNASSIGNED_KEY).sort((a, b) => (b.counts.all - a.counts.all) || a.name.localeCompare(b.name, 'ar'));
  const unassigned = list.filter((g) => g.key === UNASSIGNED_KEY);
  return [...assigned, ...unassigned];
}

function statusPill(provider) {
  const status = provider.status || VERIFICATION_STATUS.none;
  return `<span class="status-pill ${status.cls}">${escapeHtml(status.ar)}</span>`;
}

function roleBadge(provider) {
  const meta = ROLE_LABELS[provider.role] || { short: provider.role };
  const gender = provider.gender ? GENDER_LABELS[provider.gender] : null;
  return `<span class="role-badge ${provider.role}">${escapeHtml(meta.short)}</span>${gender ? ` <span class="gender-badge ${gender.cls}">${escapeHtml(gender.ar)}</span>` : ''}`;
}

function docPills(docs) {
  if (!docs.total) return '<span class="doc-pill no">مفيش مستندات مرفوعة</span>';
  return docs.list.map((doc) => {
    const meta = DOC_REVIEW_LABELS[doc.status] || { ar: doc.status || 'غير محدد', cls: '' };
    return `<button type="button" class="doc-pill doc-open ${meta.cls}" data-doc-path="${escapeHtml(doc.path || '')}" data-doc-label="${escapeHtml(doc.label)}" data-doc-meta="${escapeHtml(`${meta.ar} · ${formatDate(doc.createdAt)}`)}" title="دوس تفتح الملف نفسه">${escapeHtml(doc.label)} · ${escapeHtml(meta.ar)}</button>`;
  }).join('');
}

function availabilityOf(state, provider) {
  const row = state.liveStatus.get(provider.id);
  return row ? Boolean(row.is_available) : null;
}

function availabilityMark(state, provider) {
  const live = availabilityOf(state, provider);
  if (live === true) return '<span class="marker marker-on">متوفر</span>';
  if (live === false) return '<span class="marker marker-off">مش متوفر</span>';
  return '<span class="marker marker-unknown">متوفر؟ غير محدد</span>';
}

function statusMark(provider) {
  const status = provider.status || VERIFICATION_STATUS.none;
  return `<span class="marker marker-${provider.statusKey === 'approved' ? 'on' : provider.statusKey === 'pending' ? 'wait' : 'off'}">${escapeHtml(status.ar)}</span>`;
}

function providerBookings(state, provider) {
  const providerRowId = provider.rowId || provider.id;
  return state.data.bookings.filter((b) => (provider.role === 'physiotherapist'
    ? b.physio_id === providerRowId
    : b.nurse_id === providerRowId));
}

function clockOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });
}

function money0(value) {
  const num = Number(value || 0);
  return num > 0 ? formatEGP(num) : '0 ج.م';
}

function earningsOf(bookings) {
  const completed = bookings.filter((b) => String(b.status).toLowerCase() === 'completed');
  const paid = completed.filter((b) => String(b.payment_status || '').toLowerCase() === 'paid');
  const gross = completed.reduce((sum, b) => sum + Number(b.total_price || b.price || 0), 0);
  const commission = completed.reduce((sum, b) => sum + Number(b.commission_amount || 0), 0);
  const net = completed.reduce((sum, b) => sum + Number(b.nurse_net_amount || (Number(b.total_price || b.price || 0) - Number(b.commission_amount || 0))), 0);
  const collected = paid.reduce((sum, b) => sum + Number(b.total_price || b.price || 0), 0);
  return { completedCount: completed.length, paidCount: paid.length, gross, commission, net, collected };
}

/**
 * رقم واتساب المنصة نفسه اللي ورا أيقونة الواتساب العائمة في الموقع
 * (docs/js/config.js -> app.support.whatsapp = '201040371639').
 * أزرار الواتساب هنا بتفتح محادثة مع المنصة، مش مع المقدم، وبتجهّز رسالة
 * فيها اسم المقدم والخدمة والمحافظة عشان الموظف يكمل الحجز من هناك.
 */
const PLATFORM_WHATSAPP = '201040371639';

function whatsappHref(provider, platformNumber = PLATFORM_WHATSAPP) {
  const service = ROLE_LABELS[provider.role]?.ar || 'خدمة منزلية';
  const governorate = provider.governorate || 'بدون محافظة';
  const where = provider.city ? `${governorate} — ${provider.city}` : governorate;
  const lines = [
    `مرحباً رعاية، عايز أحجز ${service}.`,
    `المقدم: ${provider.name}`,
    `المحافظة: ${where}`,
    provider.id ? `كود المقدم: ${provider.id}` : '',
  ].filter(Boolean);
  const digits = String(platformNumber || PLATFORM_WHATSAPP).replace(/\D/g, '') || PLATFORM_WHATSAPP;
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function renderNameList(state, providers, emptyLabel) {
  if (!providers.length) return `<div class="crm-empty">${escapeHtml(emptyLabel || 'مفيش نتائج.')}</div>`;
  return `<ul class="name-list">
    ${providers.map((p) => `
      <li class="name-item">
        <button type="button" class="name-button" data-open="${escapeHtml(p.id)}">
          <span class="name-text">${escapeHtml(p.name)}</span>
          <span class="name-marks">${availabilityMark(state, p)}${statusMark(p)}</span>
        </button>
        <a class="wa-btn" href="${escapeHtml(whatsappHref(p, state.platformContact?.whatsapp))}" target="_blank" rel="noopener" title="فتح واتساب المنصة برسالة جاهزة فيها اسم المقدم والخدمة والمحافظة">واتساب</a>
      </li>`).join('')}
  </ul>`;
}

function duplicatePhones(providers) {
  const counts = new Map();
  for (const provider of providers) {
    if (!provider.phone) continue;
    const key = provider.phone.replace(/\D/g, '').slice(-10);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function providerFlags(provider, duplicates) {
  const flags = [];
  if (!provider.hasProfile) flags.push('ملف مقدم الخدمة غير موجود');
  if (!provider.phone) flags.push('مفيش رقم هاتف');
  if (provider.role === 'nurse' && !provider.gender) flags.push('الجنس غير مسجل');
  if (provider.statusKey === 'approved' && provider.providerActive === false) flags.push('معتمد لكن الحساب غير مفعّل');
  if (provider.archived) flags.push('مؤرشف');
  if (provider.phone) {
    const phoneKey = provider.phone.replace(/\D/g, '').slice(-10);
    if (phoneKey && (duplicates.get(phoneKey) || 0) > 1) flags.push('رقم هاتف مكرر');
  }
  if (provider.statusKey === 'rejected' && provider.rejectionReason) flags.push(`سبب الرفض: ${provider.rejectionReason}`);
  return flags;
}

function renderProviderCard(provider, duplicates) {
  const phone = phoneInfo(provider.phone);
  const flags = providerFlags(provider, duplicates);
  const priceLabel = provider.role === 'physiotherapist' ? 'سعر الجلسة' : 'سعر الزيارة';
  const lines = [];
  if (provider.specialization) lines.push(`<div class="provider-line"><span class="k">التخصص</span><span class="v">${escapeHtml(provider.specialization)}</span></div>`);
  lines.push(`<div class="provider-line"><span class="k">${priceLabel}</span><span class="v">${escapeHtml(formatEGP(provider.price))}</span></div>`);
  if (provider.experienceYears !== null && provider.experienceYears !== undefined) lines.push(`<div class="provider-line"><span class="k">سنوات الخبرة</span><span class="v">${formatNumber(provider.experienceYears)}</span></div>`);
  lines.push(`<div class="provider-line"><span class="k">الهاتف</span><span class="v">${phone.shown ? `<a href="tel:${escapeHtml(phone.tel)}" dir="ltr">${escapeHtml(phone.shown)}</a>` : '<span class="text-muted">—</span>'}</span></div>`);
  lines.push(`<div class="provider-line"><span class="k">العقد</span><span class="v">${escapeHtml(provider.contractLabel)}</span></div>`);

  return `
    <article class="provider-card role-${provider.role}">
      <div class="provider-top">
        <div>
          <div class="provider-name">${escapeHtml(provider.name)}</div>
          <div class="text-muted" style="font-size:12px">${escapeHtml(provider.city || 'مدينة غير محددة')} · انضم ${escapeHtml(formatDate(provider.joinedAt))}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
          ${roleBadge(provider)}
          ${statusPill(provider)}
        </div>
      </div>
      <div class="provider-lines">${lines.join('')}</div>
      <div class="doc-pills">${docPills(provider.docs)}</div>
      ${flags.length ? `<div class="flex-gap">${flags.map((flag) => `<span class="flag">! ${escapeHtml(flag)}</span>`).join('')}</div>` : ''}
      <div class="provider-foot">
        ${phone.tel ? `<a class="btn btn-sm btn-primary" href="tel:${escapeHtml(phone.tel)}">اتصال</a>` : ''}
        <button type="button" class="btn btn-sm btn-outline" data-edit="${escapeHtml(provider.id)}">تعديل البيانات</button>
        <span class="text-muted" style="font-size:11.5px">المستندات: ${formatNumber(provider.docs.total)} (${formatNumber(provider.docs.approved)} معتمد · ${formatNumber(provider.docs.pending)} قيد المراجعة)</span>
      </div>
    </article>`;
}

function governorateWarnings(group) {
  const warnings = [];
  const noProfile = group.providers.filter((p) => !p.hasProfile);
  const noPhone = group.providers.filter((p) => !p.phone);
  const noGender = group.providers.filter((p) => p.role === 'nurse' && !p.gender);
  const approvedInactive = group.providers.filter((p) => p.statusKey === 'approved' && p.providerActive === false);
  const noDocs = group.providers.filter((p) => p.hasProfile && p.docs.total === 0);
  const approvedNoDocs = group.providers.filter((p) => p.statusKey === 'approved' && p.docs.approved === 0);
  if (noGender.length) warnings.push(`${formatNumber(noGender.length)} ممرض من غير جنس مسجل (${noGender.slice(0, 6).map((p) => p.name).join('، ')}${noGender.length > 6 ? '…' : ''}).`);
  if (noProfile.length) warnings.push(`${formatNumber(noProfile.length)} حساب بدور مقدم خدمة لكن من غير ملف مقدم خدمة.`);
  if (noPhone.length) warnings.push(`${formatNumber(noPhone.length)} حساب من غير رقم هاتف.`);
  if (approvedInactive.length) warnings.push(`${formatNumber(approvedInactive.length)} مقدم معتمد لكن حسابه مش مفعّل.`);
  if (noDocs.length) warnings.push(`${formatNumber(noDocs.length)} مقدم من غير أي مستند مرفوع.`);
  if (approvedNoDocs.length) warnings.push(`${formatNumber(approvedNoDocs.length)} مقدم «معتمد» من غير مستند معتمد.`);
  return warnings;
}

export async function mountProvidersPage(ctx) {
  if (ctx.blocked) return;

  const supabase = getSupabaseClient();
  const actor = { id: ctx.admin?.id, full_name: ctx.profile?.full_name, email: ctx.profile?.email };
  const access = ctx.access || { isAdmin: false, role: 'viewer', permissions: [] };
  const isAdmin = Boolean(access.isAdmin);
  const can = (permission) => isAdmin || (access.permissions || []).includes(permission);
  const canView = (viewKey) => isAdmin || can(VIEW_PERMISSION[viewKey] || 'view.providers');
  const state = {
    data: null, providers: [], groups: [], audit: [], patients: [], pinned: [], liveStatus: new Map(), detailId: null, revenueFrom: '', revenueTo: '',
    platformContact: null, platformSettings: {}, docFilter: 'pending', storage: { path: '', entries: [], error: '', loaded: false, loading: false },
    visitTimes: new Map(), staff: [], staffCandidates: [], staffError: '',
    selectedKey: null, section: 'all', query: '', view: 'providers',
    filters: { status: '', city: '', priceMin: '', priceMax: '', expMin: '', activeOnly: false },
  };

  const viewEl = document.getElementById('gov-view');
  const chipsEl = document.getElementById('gov-chips');
  const subEl = document.getElementById('gov-picker-sub');
  const searchEl = document.getElementById('provider-search');
  const searchClear = document.getElementById('search-clear');
  const searchMeta = document.getElementById('search-meta');
  const updatedEl = document.getElementById('last-updated');
  const navEl = document.getElementById('crm-sidebar');

  // الشريط الجانبي بيتقلّم حسب صلاحيات الحساب: اللي مش مصرح له بشاشة مش بيشوفها.
  navEl?.querySelectorAll('[data-view]').forEach((item) => {
    const key = item.dataset.view;
    if (key === 'staff') { if (!isAdmin) item.remove(); return; }
    if (!canView(key)) item.remove();
  });

  function setView(view) {
    state.view = view;
    navEl?.querySelectorAll('[data-view]').forEach((item) => item.classList.toggle('active', item.dataset.view === view));
    document.querySelectorAll('[data-only="providers"]').forEach((el) => { el.hidden = view !== 'providers'; });
    document.querySelectorAll('[data-only="search"]').forEach((el) => { el.hidden = view === 'audit' || view === 'documents' || view === 'coverage' || view === 'availability' || view === 'quality' || view === 'patients' || view === 'contact'; });
    render();
  }

  function readHash() {
    const m = /gov=([^&]+)/.exec(window.location.hash || '');
    return m ? decodeURIComponent(m[1]) : null;
  }
  function setHashKey(key) {
    const hash = `#gov=${encodeURIComponent(key)}`;
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  }

  function providerMatches(provider) {
    const f = state.filters;
    if (f.status && provider.statusKey !== f.status) return false;
    if (f.activeOnly && provider.providerActive === false) return false;
    if (f.city && !String(provider.city || '').toLowerCase().includes(f.city.toLowerCase())) return false;
    if (f.priceMin && Number(provider.price || 0) < Number(f.priceMin)) return false;
    if (f.priceMax && Number(provider.price || 0) > Number(f.priceMax)) return false;
    if (f.expMin && Number(provider.experienceYears || 0) < Number(f.expMin)) return false;
    if (state.query.trim()) {
      const q = state.query.trim().toLowerCase();
      const hay = [provider.name, provider.phone, provider.city, provider.specialization, provider.governorate].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  /* ------------------------------ views ------------------------------ */

  function renderProvidersView() {
    const groups = state.groups;
    if (chipsEl) {
      chipsEl.innerHTML = groups.length ? groups.map((group) => `
        <button type="button" class="gov-chip ${state.selectedKey === group.key ? 'active' : ''} ${group.key === UNASSIGNED_KEY ? 'is-unassigned' : ''}" data-gov="${escapeHtml(group.key)}">
          <span>${escapeHtml(group.name)}</span><span class="gov-count">${formatNumber(group.counts.all)}</span>
        </button>`).join('') : '<div class="crm-empty">مفيش مقدمي خدمة مسجلين.</div>';
      chipsEl.querySelectorAll('.gov-chip').forEach((chip) => chip.addEventListener('click', () => {
        state.selectedKey = chip.dataset.gov;
        state.emptyGovName = null;
        state.section = 'all';
        setHashKey(state.selectedKey);
        render();
      }));
    }

    const group = groups.find((g) => g.key === state.selectedKey);
    if (!group) {
      if (viewEl) viewEl.innerHTML = state.emptyGovName
        ? `<div class="crm-card"><div class="crm-empty"><strong>${escapeHtml(state.emptyGovName)}</strong> — مفيش مقدمي خدمة مسجلين في المحافظة دي لسه (0).</div></div>`
        : '<div class="crm-card"><div class="crm-empty">اختار محافظة.</div></div>';
      return;
    }

    const list = group.providers.filter((p) => (state.section === 'all' || sectionOf(p) === state.section) && providerMatches(p));
    const duplicates = duplicatePhones(group.providers);
    const warnings = governorateWarnings(group);
    const noGenderAtAll = group.counts.unknown > 0 && group.counts.male === 0 && group.counts.female === 0;
    const genderNotice = noGenderAtAll ? `<div class="crm-alert crm-alert-info" style="margin:0 0 14px">
        <strong>${formatNumber(group.counts.unknown)} ممرض/ممرضة من غير جنس مسجل.</strong>
        دوس «تعديل البيانات» على أي كارت وحدد الجنس، وهو هيروح لقسمه لوحده على طول.
      </div>` : '';
    const tabs = SECTIONS.filter((s) => s.key !== 'unknown' || group.counts.unknown > 0);

    viewEl.innerHTML = `
      ${genderNotice}
      <div class="crm-card mb-16">
        <div class="gov-head">
          <div>
            <h3>${escapeHtml(group.name)}</h3>
            <div class="gov-head-meta">${formatNumber(group.counts.all)} مقدم خدمة · ${formatNumber(group.counts.male)} ممرضين · ${formatNumber(group.counts.female)} ممرضات · ${formatNumber(group.counts.physio)} علاج طبيعي</div>
          </div>
          <div class="service-tabs">${tabs.map((s) => `<button type="button" class="service-tab ${state.section === s.key ? 'active' : ''}" data-section="${s.key}">${escapeHtml(s.label)} <span class="tab-count">${formatNumber(group.counts[s.key])}</span></button>`).join('')}</div>
        </div>
        <div class="crm-grid gov-kpis">
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">إجمالي المقدمين</div><div class="crm-kpi-value">${formatNumber(group.counts.all)}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">مفعّلون</div><div class="crm-kpi-value">${formatNumber(group.counts.active)}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">معتمدون</div><div class="crm-kpi-value text-success">${formatNumber(group.counts.approved)}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">قيد المراجعة</div><div class="crm-kpi-value text-warning">${formatNumber(group.counts.pending)}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">مستندات معلقة</div><div class="crm-kpi-value">${formatNumber(group.counts.pendingDocs)}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">مدن مغطاة</div><div class="crm-kpi-value">${formatNumber(group.counts.cities)}</div></div>
        </div>
      </div>

      <div class="crm-card mb-16">
        ${renderNameList(state, list, 'مفيش نتائج بالقسم أو الفلاتر دي.')}
      </div>

      <div class="crm-card gov-warnings">
        <div class="flex-gap" style="justify-content:space-between">
          <h3 class="crm-card-title" style="margin:0">ملاحظات على بيانات ${escapeHtml(group.name)}</h3>
          ${can('act.export') ? `<button type="button" class="btn btn-sm btn-outline" id="export-gov">⬇️ تصدير المحافظة Excel</button>` : ''}
        </div>
        ${warnings.length ? `<ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : '<p class="text-muted" style="margin:0">مفيش ملاحظات.</p>'}
      </div>`;

    viewEl.querySelectorAll('[data-section]').forEach((tab) => tab.addEventListener('click', () => { state.section = tab.dataset.section; render(); }));
    viewEl.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEdit(btn.dataset.edit)));
    document.getElementById('export-gov')?.addEventListener('click', () => exportProviders(group.providers, group.name));
  }

  /* ---------------------- المستندات: عرض الملف نفسه ---------------------- */

  function openDocumentViewer({ path, label, meta }) {
    const overlay = document.createElement('div');
    overlay.className = 'crm-modal';
    overlay.innerHTML = `
      <div class="crm-modal-card doc-viewer">
        <div class="flex-gap" style="justify-content:space-between;margin-bottom:10px">
          <div>
            <h3 class="crm-card-title" style="margin:0">${escapeHtml(label || 'مستند')}</h3>
            <div class="text-muted" style="font-size:12px">${escapeHtml(meta || '')}</div>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" data-close>✕</button>
        </div>
        <div class="doc-viewer-body" id="doc-viewer-body"><div class="crm-loading">بيفتح الملف...</div></div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', () => overlay.remove()));
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });

    const body = overlay.querySelector('#doc-viewer-body');
    (async () => {
      try {
        const url = await signDocUrl(supabase, path);
        const kind = docKind(path);
        const fileName = String(path || '').split('/').pop() || 'document';
        const actions = `<div class="flex-gap" style="margin-bottom:10px">
          <a class="btn btn-sm btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener">فتح في تاب جديد</a>
          <a class="btn btn-sm btn-outline" href="${escapeHtml(url)}" download="${escapeHtml(fileName)}">تنزيل</a>
          <span class="text-muted" style="font-size:11.5px">رابط مؤقت لمدة ساعة، والملف مش بيتنسخ ولا بيتشارك</span>
        </div>`;
        if (kind === 'image') {
          body.innerHTML = `${actions}<img class="doc-viewer-img" src="${escapeHtml(url)}" alt="${escapeHtml(label || '')}" />`;
        } else if (kind === 'pdf') {
          body.innerHTML = `${actions}<iframe class="doc-viewer-frame" src="${escapeHtml(url)}" title="${escapeHtml(label || '')}"></iframe>`;
        } else {
          body.innerHTML = `${actions}<div class="crm-empty">الملف من نوع مش بيتعرض جوه الصفحة — افتحه من الزرار اللي فوق.</div>`;
        }
      } catch (err) {
        body.innerHTML = `<div class="crm-empty text-danger">مقدرتش أفتح الملف: ${escapeHtml(err.message || err)}
          <div class="text-muted" style="margin-top:8px;font-size:12px">المسار: <span dir="ltr">${escapeHtml(path || '—')}</span></div></div>`;
      }
    })();
  }

  function allDocumentRows() {
    const rows = [];
    for (const provider of state.providers) {
      if (!provider.hasProfile) continue;
      for (const doc of provider.docs.list) rows.push({ provider, doc });
    }
    return rows;
  }

  function folderLabel(name, parentPath) {
    if (!parentPath) {
      if (name === 'receipts') return 'إيصالات دفع المرضى';
      if (name === 'platform_docs') return 'ملفات المنصة الرسمية';
      const provider = state.providers.find((p) => p.id === name || p.rowId === name || p.userId === name);
      if (provider) return `${provider.name} — ${provider.governorate || 'بدون محافظة'}`;
      return name;
    }
    if (parentPath === 'receipts') {
      const booking = state.data.bookings.find((b) => b.id === name);
      return booking ? `حجز ${booking.visit_date || ''} — ${formatEGP(booking.total_price || booking.price)}` : name;
    }
    return name;
  }

  function storageInner() {
    const st = state.storage;
    if (st.loading) return '<div class="crm-loading">بيقرأ ملفات التخزين...</div>';
    if (st.error) return `<div class="crm-empty text-danger">تعذر قراءة التخزين: ${escapeHtml(st.error)}</div>`;
    const entries = st.entries || [];
    if (!entries.length) return '<div class="crm-empty">المجلد فاضي.</div>';
    const items = entries.map((entry) => {
      const childPath = st.path ? `${st.path}/${entry.name}` : entry.name;
      const isFolder = !entry.id && !entry.metadata;
      if (isFolder) {
        return `<li class="storage-item"><button type="button" class="storage-open" data-storage-open="${escapeHtml(childPath)}">📁 ${escapeHtml(folderLabel(entry.name, st.path))}</button></li>`;
      }
      const size = entry.metadata?.size ? `${Math.max(1, Math.round(Number(entry.metadata.size) / 1024))} ك.ب` : '';
      const when = entry.created_at ? formatDate(entry.created_at) : (entry.updated_at ? formatDate(entry.updated_at) : '');
      const kind = docKind(entry.name);
      const icon = kind === 'image' ? '🖼️' : kind === 'pdf' ? '📄' : '📎';
      return `<li class="storage-item"><button type="button" class="storage-file" data-doc-path="${escapeHtml(childPath)}" data-doc-label="${escapeHtml(entry.name)}" data-doc-meta="${escapeHtml([size, when].filter(Boolean).join(' · '))}">${icon} ${escapeHtml(entry.name)}<span class="text-muted" style="font-size:11px">${escapeHtml([size, when].filter(Boolean).join(' · '))}</span></button></li>`;
    }).join('');
    return `<ul class="storage-list">${items}</ul>`;
  }

  function storageCard() {
    const st = state.storage;
    return `
      <div class="crm-card mt-16">
        <div class="flex-gap" style="justify-content:space-between;align-items:flex-start">
          <div>
            <h3 class="crm-card-title" style="margin:0">كل الملفات المرفوعة على المنصة</h3>
            <div class="text-muted" style="font-size:12.5px">مقروءة من التخزين الخاص مباشرة — بتشمل أي ملف اترفع ومهما كان نوعه، حتى لو مالوش صف في جدول المستندات.</div>
          </div>
          <div class="flex-gap">
            ${st.path ? `<button type="button" class="btn btn-sm btn-outline" data-storage-up="${escapeHtml(st.path.includes('/') ? st.path.split('/').slice(0, -1).join('/') : '')}">↖ فوق</button>` : ''}
            <button type="button" class="btn btn-sm btn-outline" data-storage-up="">🔄 تحديث</button>
          </div>
        </div>
        <div class="text-muted" style="font-size:11.5px;margin:6px 0 10px" dir="ltr">private-docs/${escapeHtml(st.path || '')}</div>
        <div id="storage-body">${storageInner()}</div>
      </div>`;
  }

  async function loadStorage(path) {
    state.storage = { path, entries: [], error: '', loaded: false, loading: true };
    const host = document.getElementById('storage-body');
    if (host) host.innerHTML = storageInner();
    try {
      const entries = await listBucketFolder(supabase, path);
      state.storage = { path, entries, error: '', loaded: true, loading: false };
    } catch (err) {
      state.storage = { path, entries: [], error: err.message || String(err), loaded: true, loading: false };
    }
    const host2 = document.getElementById('storage-body');
    if (host2) host2.innerHTML = storageInner();
  }

  function renderDocumentsView() {
    const all = allDocumentRows();
    const pending = all.filter((row) => row.doc.status === 'pending');
    const filtered = state.docFilter === 'all' ? all : pending;
    const rows = filtered
      .slice()
      .sort((a, b) => String(b.doc.createdAt || '').localeCompare(String(a.doc.createdAt || '')));

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between;align-items:flex-start">
          <div>
            <h3 class="crm-card-title" style="margin:0">صندوق المستندات</h3>
            <div class="text-muted" style="font-size:13px">${formatNumber(pending.length)} مستند مستني مراجعة · ${formatNumber(all.length)} مستند إجمالاً في ${formatNumber(new Set(all.map((r) => r.provider.govKey)).size)} محافظة · دوس على اسم المستند يفتح الملف نفسه</div>
          </div>
          <div class="flex-gap">
            <button type="button" class="btn btn-sm ${state.docFilter === 'pending' ? 'btn-primary' : 'btn-outline'}" data-doc-filter="pending">معلقة (${formatNumber(pending.length)})</button>
            <button type="button" class="btn btn-sm ${state.docFilter === 'all' ? 'btn-primary' : 'btn-outline'}" data-doc-filter="all">الكل (${formatNumber(all.length)})</button>
            ${can('act.export') ? `<button type="button" class="btn btn-sm btn-outline" id="export-docs">⬇️ تصدير Excel</button>` : ''}
          </div>
        </div>
      </div>
      <div class="crm-card">
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead><tr><th>المقدم</th><th>المحافظة</th><th>المستند</th><th>النوع</th><th>مرفوع</th><th>الحالة</th><th>قرار</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map(({ provider, doc }) => {
                const review = DOC_REVIEW_LABELS[doc.status] || { ar: doc.status || 'غير محدد', cls: '' };
                return `
                <tr>
                  <td><button type="button" class="link-name" data-open="${escapeHtml(provider.id)}">${escapeHtml(provider.name)}</button><div class="text-muted" style="font-size:11px">${escapeHtml(ROLE_LABELS[provider.role]?.short || provider.role)}</div></td>
                  <td>${escapeHtml(provider.governorate || '—')}</td>
                  <td><button type="button" class="doc-open-btn" data-doc-path="${escapeHtml(doc.path || '')}" data-doc-label="${escapeHtml(`${provider.name} — ${doc.label}`)}" data-doc-meta="${escapeHtml(`${review.ar} · ${formatDate(doc.createdAt)}`)}">${doc.kind === 'image' ? '🖼️' : doc.kind === 'pdf' ? '📄' : '📎'} ${escapeHtml(doc.label)}</button></td>
                  <td>${provider.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض'}</td>
                  <td>${escapeHtml(formatDate(doc.createdAt))}</td>
                  <td><span class="doc-pill ${review.cls}">${escapeHtml(review.ar)}</span></td>
                  <td>${doc.status === 'pending' && can('act.doc.review') ? `
                    <button class="btn btn-sm btn-primary" data-doc-approve="${escapeHtml(doc.id)}" data-doc-kind="${provider.role === 'physiotherapist' ? 'physio' : 'nurse'}" data-doc-provider="${escapeHtml(provider.id)}">اعتماد</button>
                    <button class="btn btn-sm btn-outline" data-doc-reject="${escapeHtml(doc.id)}" data-doc-kind="${provider.role === 'physiotherapist' ? 'physio' : 'nurse'}" data-doc-provider="${escapeHtml(provider.id)}">رفض</button>` : '<span class="text-muted">—</span>'}
                  </td>
                </tr>`;
              }).join('') : '<tr><td colspan="7" style="text-align:center;padding:26px" class="text-muted">مفيش مستندات في الفلتر ده.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
      ${storageCard()}`;

    const doReview = async (docId, kind, providerId, status, reason) => {
      const provider = state.providers.find((p) => p.id === providerId);
      try {
        if (kind === 'physio') await reviewPhysioDoc(supabase, docId, status, reason, actor.id);
        else await reviewNurseDoc(supabase, docId, status, reason, actor.id);
        await logAudit(supabase, actor, {
          action: status === 'approved' ? 'doc.approve' : 'doc.reject',
          entity: kind === 'physio' ? 'physiotherapist_documents' : 'nurse_documents',
          entityId: docId,
          entityLabel: provider ? `${provider.name} — ${provider.governorate || 'بدون محافظة'}` : null,
          details: { status, reason: reason || null },
        });
        showToast(status === 'approved' ? 'تم اعتماد المستند' : 'تم رفض المستند', 'success');
        await reload();
      } catch (err) {
        showToast(`تعذر تحديث المستند: ${err.message || err}`, 'error');
      }
    };

    viewEl.querySelectorAll('[data-doc-filter]').forEach((btn) => btn.addEventListener('click', () => {
      state.docFilter = btn.dataset.docFilter === 'all' ? 'all' : 'pending';
      render();
    }));
    viewEl.querySelectorAll('[data-doc-approve]').forEach((btn) => btn.addEventListener('click', () => doReview(btn.dataset.docApprove, btn.dataset.docKind, btn.dataset.docProvider, 'approved')));
    viewEl.querySelectorAll('[data-doc-reject]').forEach((btn) => btn.addEventListener('click', () => {
      const reason = window.prompt('سبب الرفض؟', '') || '';
      doReview(btn.dataset.docReject, btn.dataset.docKind, btn.dataset.docProvider, 'rejected', reason);
    }));
    document.getElementById('export-docs')?.addEventListener('click', () => {
      downloadCsv('reaya-documents.csv', rows.map(({ provider, doc }) => ({
        'المقدم': provider.name, 'الدور': provider.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض',
        'المحافظة': provider.governorate || '', 'المدينة': provider.city || '', 'المستند': doc.label,
        'النوع': doc.kind, 'الحالة': (DOC_REVIEW_LABELS[doc.status] || {}).ar || doc.status || '',
        'تاريخ الرفع': doc.createdAt || '', 'مسار الملف': doc.path || '',
      })));
    });

    if (!state.storage.loaded && !state.storage.loading) loadStorage(state.storage.path || '');
  }

  /* ---------------------- الفريق والصلاحيات ---------------------- */

  function staffRoleLabel(role) {
    return STAFF_ROLES[role]?.label || role || 'غير محدد';
  }

  function permissionChecks(selected = []) {
    return `<div class="perm-grid">${PERMISSIONS.map((perm) => `
      <label class="pin-option"><input type="checkbox" name="perm" value="${escapeHtml(perm.key)}" ${selected.includes(perm.key) ? 'checked' : ''} /> ${escapeHtml(perm.label)}</label>`).join('')}</div>`;
  }

  async function renderStaffView() {
    if (!isAdmin) {
      viewEl.innerHTML = '<div class="crm-card"><div class="crm-empty">إدارة الفريق والصلاحيات للمدير بس.</div></div>';
      return;
    }
    if (!state.staffCandidates.length) {
      try { state.staffCandidates = await loadStaffCandidates(supabase); } catch { state.staffCandidates = []; }
    }
    const staff = state.staff || [];
    const taken = new Set(staff.map((row) => row.user_id));
    const candidates = state.staffCandidates.filter((row) => !taken.has(row.id));

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between;align-items:flex-start">
          <div>
            <h3 class="crm-card-title" style="margin:0">الفريق والصلاحيات</h3>
            <div class="text-muted" style="font-size:13px">${formatNumber(staff.length)} موظف في الـCRM · الصلاحيات بتحدد كل شاشة وكل إجراء. الحساب نفسه بيتعمل من المنصة، وهنا بتديله وصول للـCRM بس.</div>
          </div>
        </div>
        ${state.staffError ? `<div class="crm-empty text-danger" style="margin-top:10px">تعذر تحميل الفريق: ${escapeHtml(state.staffError)}</div>` : ''}
      </div>

      <div class="crm-card mb-16">
        <h3 class="crm-card-title">إضافة موظف</h3>
        ${candidates.length ? `
        <form id="staff-form" class="crm-form-grid">
          <div class="crm-field"><label>الحساب</label>
            <select class="crm-select" name="user_id" required>
              <option value="">اختار حساب موجود</option>
              ${candidates.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.full_name || c.email || c.phone || c.id)} — ${escapeHtml(c.email || c.phone || '')} (${escapeHtml(c.role || '')})</option>`).join('')}
            </select>
          </div>
          <div class="crm-field"><label>الدور</label>
            <select class="crm-select" name="role" id="staff-role">
              ${Object.entries(STAFF_ROLES).map(([key, meta]) => `<option value="${escapeHtml(key)}">${escapeHtml(meta.label)}</option>`).join('')}
            </select>
          </div>
          <div class="crm-field" style="grid-column:1/-1"><label>ملاحظة (اختياري)</label><input class="crm-input" name="note" placeholder="مثال: مسؤول مستندات الفيوم" /></div>
          <div class="crm-field" style="grid-column:1/-1"><label>الصلاحيات</label>
            <div id="staff-perms">${permissionChecks(STAFF_ROLES.manager.permissions)}</div>
          </div>
          <div class="flex-gap" style="grid-column:1/-1;justify-content:flex-end">
            <button type="submit" class="btn btn-primary">إضافة للفريق</button>
          </div>
        </form>` : '<div class="crm-empty">مفيش حسابات متاحة للإضافة. أي حساب جديد بيتعمل من المنصة أول، وبعدها يظهر هنا.</div>'}
      </div>

      <div class="crm-card">
        <h3 class="crm-card-title">الموظفون</h3>
        ${staff.length ? `<div class="crm-table-wrap"><table class="crm-table">
          <thead><tr><th>الاسم</th><th>الحساب</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>${staff.map((row) => `
            <tr>
              <td>${escapeHtml(row.full_name || '—')}</td>
              <td dir="ltr">${escapeHtml(row.email || row.phone || row.user_id)}</td>
              <td>${escapeHtml(staffRoleLabel(row.role))}</td>
              <td>${formatNumber((row.permissions || []).length)} صلاحية</td>
              <td>${row.is_active ? '<span class="doc-pill ok">مفعّل</span>' : '<span class="doc-pill no">موقوف</span>'}</td>
              <td>
                <button class="btn btn-sm btn-outline" data-staff-edit="${escapeHtml(row.id)}">الصلاحيات</button>
                <button class="btn btn-sm ${row.is_active ? 'btn-outline' : 'btn-primary'}" data-staff-toggle="${escapeHtml(row.id)}">${row.is_active ? 'إيقاف' : 'تفعيل'}</button>
                <button class="btn btn-sm btn-outline" data-staff-delete="${escapeHtml(row.id)}">إزالة</button>
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="crm-empty">مفيش موظفين لسه. المدير بس هو اللي داخل. ضيف أول موظف من الفورم اللي فوق لما تحدد مين هو.</div>'}
      </div>`;

    document.getElementById('staff-role')?.addEventListener('change', (event) => {
      const preset = STAFF_ROLES[event.target.value]?.permissions || [];
      const host = document.getElementById('staff-perms');
      if (host) host.innerHTML = permissionChecks(preset);
    });

    document.getElementById('staff-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const userId = String(form.get('user_id') || '');
      if (!userId) return;
      const candidate = state.staffCandidates.find((c) => c.id === userId);
      const permissions = [...event.target.querySelectorAll('input[name="perm"]:checked')].map((el) => el.value);
      try {
        await saveStaff(supabase, {
          user_id: userId,
          full_name: candidate?.full_name || null,
          email: candidate?.email || null,
          phone: candidate?.phone || null,
          role: String(form.get('role') || 'viewer'),
          permissions,
          note: String(form.get('note') || '').trim() || null,
          created_by: actor.id || null,
        });
        await logAudit(supabase, actor, { action: 'staff.add', entity: 'crm_staff', entityLabel: candidate?.full_name || userId, details: { role: form.get('role'), permissions } });
        showToast('اتضاف للفريق', 'success');
        state.staff = await loadStaff(supabase);
        render();
      } catch (err) { showToast(`تعذر الإضافة: ${err.message || err}`, 'error'); }
    });

    viewEl.querySelectorAll('[data-staff-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
      const row = state.staff.find((r) => r.id === btn.dataset.staffToggle);
      if (!row) return;
      try {
        await saveStaff(supabase, { ...row, is_active: !row.is_active });
        await logAudit(supabase, actor, { action: row.is_active ? 'staff.suspend' : 'staff.activate', entity: 'crm_staff', entityId: row.id, entityLabel: row.full_name || row.email });
        state.staff = await loadStaff(supabase);
        render();
      } catch (err) { showToast(`تعذر التحديث: ${err.message || err}`, 'error'); }
    }));

    viewEl.querySelectorAll('[data-staff-delete]').forEach((btn) => btn.addEventListener('click', async () => {
      const row = state.staff.find((r) => r.id === btn.dataset.staffDelete);
      if (!row || !window.confirm(`إزالة ${row.full_name || row.email} من فريق الـCRM؟ الحساب نفسه مش بيتأثر.`)) return;
      try {
        await deleteStaff(supabase, row.id);
        await logAudit(supabase, actor, { action: 'staff.remove', entity: 'crm_staff', entityId: row.id, entityLabel: row.full_name || row.email });
        state.staff = await loadStaff(supabase);
        render();
      } catch (err) { showToast(`تعذر الإزالة: ${err.message || err}`, 'error'); }
    }));

    viewEl.querySelectorAll('[data-staff-edit]').forEach((btn) => btn.addEventListener('click', () => {
      const row = state.staff.find((r) => r.id === btn.dataset.staffEdit);
      if (!row) return;
      const overlay = document.createElement('div');
      overlay.className = 'crm-modal';
      overlay.innerHTML = `
        <div class="crm-modal-card">
          <div class="flex-gap" style="justify-content:space-between;margin-bottom:12px">
            <h3 class="crm-card-title" style="margin:0">صلاحيات ${escapeHtml(row.full_name || row.email || '')}</h3>
            <button type="button" class="btn btn-sm btn-ghost" data-close>✕</button>
          </div>
          <form id="staff-perm-form">
            <div class="crm-field"><label>الدور</label>
              <select class="crm-select" name="role">
                ${Object.entries(STAFF_ROLES).map(([key, meta]) => `<option value="${escapeHtml(key)}" ${row.role === key ? 'selected' : ''}>${escapeHtml(meta.label)}</option>`).join('')}
              </select>
            </div>
            <div class="crm-field" style="margin-top:10px"><label>الصلاحيات</label>${permissionChecks(row.permissions || [])}</div>
            <div class="flex-gap" style="justify-content:flex-end;margin-top:14px">
              <button type="button" class="btn btn-outline" data-close>إلغاء</button>
              <button type="submit" class="btn btn-primary">حفظ</button>
            </div>
          </form>
        </div>`;
      document.body.appendChild(overlay);
      overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => overlay.remove()));
      overlay.querySelector('#staff-perm-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const permissions = [...overlay.querySelectorAll('input[name="perm"]:checked')].map((el) => el.value);
        const role = new FormData(event.target).get('role');
        try {
          await saveStaff(supabase, { ...row, role, permissions });
          await logAudit(supabase, actor, { action: 'staff.permissions', entity: 'crm_staff', entityId: row.id, entityLabel: row.full_name || row.email, details: { role, permissions } });
          overlay.remove();
          state.staff = await loadStaff(supabase);
          showToast('اتحفظت الصلاحيات', 'success');
          render();
        } catch (err) { showToast(`تعذر الحفظ: ${err.message || err}`, 'error'); }
      });
    }));
  }

  /* ---------------------- قنوات التواصل الحقيقية ---------------------- */

  function renderContactView() {
    const contact = state.platformContact || {};
    const payments = state.platformSettings?.payment_methods || {};
    const coverage = state.platformSettings?.service_coverage || {};
    const waDigits = String(contact.whatsapp || PLATFORM_WHATSAPP).replace(/\D/g, '');
    const phone = contact.phone || (waDigits ? `+${waDigits}` : '');
    const vodafone = payments.vodafone_cash || {};
    const instapay = payments.instapay || {};
    const govs = Array.isArray(coverage.activeGovernorates) ? coverage.activeGovernorates : [];
    const loadedAt = contact.loadedAt ? new Date(contact.loadedAt).toLocaleString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '—';

    const line = (label, value, action) => `
      <div class="provider-line"><span class="k">${escapeHtml(label)}</span>
        <span class="v">${value ? (action || escapeHtml(value)) : '<span class="text-muted">غير متاح</span>'}</span></div>`;

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between;align-items:flex-start">
          <div>
            <h3 class="crm-card-title" style="margin:0">قنوات التواصل</h3>
            <div class="text-muted" style="font-size:13px">القيم دي بتتقرأ من إعدادات المنصة نفسها (docs/js/config.js) في كل تحميل — أي تغيير هناك بيظهر هنا، مفيش نسخة ثابتة في الـCRM.</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="refresh-contact">🔄 اقرأ من المنصة تاني</button>
        </div>
        ${contact.error ? `<div class="crm-empty text-danger" style="margin-top:10px">مقدرتش أقرأ إعدادات المنصة: ${escapeHtml(contact.error)} — القيم اللي تحت آخر قيمة معروفة.</div>` : ''}
      </div>

      <div class="crm-grid crm-grid-2">
        <div class="crm-card">
          <h3 class="crm-card-title">خدمة العملاء</h3>
          <div class="provider-lines">
            ${line('واتساب المنصة', waDigits, `<a href="https://wa.me/${escapeHtml(waDigits)}" target="_blank" rel="noopener" dir="ltr">${escapeHtml(waDigits)}</a>`)}
            ${line('رقم الاتصال', phone, `<a href="tel:${escapeHtml(phone)}" dir="ltr">${escapeHtml(phone)}</a>`)}
            ${line('إيميل الدعم', contact.email, `<a href="mailto:${escapeHtml(contact.email)}" dir="ltr">${escapeHtml(contact.email)}</a>`)}
            ${line('ساعات العمل', contact.hours)}
            ${line('الموقع', contact.siteUrl, contact.siteUrl ? `<a href="${escapeHtml(contact.siteUrl)}" target="_blank" rel="noopener" dir="ltr">فتح الموقع</a>` : '')}
          </div>
        </div>
        <div class="crm-card">
          <h3 class="crm-card-title">أرقام الدفع الرسمية</h3>
          <div class="provider-lines">
            ${line('فودافون كاش', vodafone.phone || vodafone.number || '', `<span dir="ltr">${escapeHtml(vodafone.phone || vodafone.number || '')}</span> <span class="text-muted" style="font-size:11px">${vodafone.enabled ? 'مفعّل' : 'موقوف'}</span>`)}
            ${line('إنستاباي', instapay.handle || '', `<span dir="ltr">${escapeHtml(instapay.handle || '')}</span> <span class="text-muted" style="font-size:11px">${instapay.enabled ? 'مفعّل' : 'موقوف'}</span>`)}
            ${line('اسم المستفيد', vodafone.name || instapay.name || '')}
          </div>
          <div class="text-muted" style="font-size:11.5px;margin-top:8px">مقروءة من إعدادات المنصة (platform_settings → payment_methods)، مش مكتوبة هنا.</div>
        </div>
      </div>

      <div class="crm-grid crm-grid-2 mt-16">
        <div class="crm-card">
          <h3 class="crm-card-title">حسابات المنصة</h3>
          <div class="provider-lines">
            ${line('فيسبوك', contact.facebook, contact.facebook ? `<a href="${escapeHtml(contact.facebook)}" target="_blank" rel="noopener">فتح الصفحة</a>` : '')}
            ${line('إنستجرام', contact.instagram, contact.instagram ? `<a href="${escapeHtml(contact.instagram)}" target="_blank" rel="noopener">فتح الحساب</a>` : '')}
          </div>
        </div>
        <div class="crm-card">
          <h3 class="crm-card-title">نطاق الخدمة المعلن على المنصة</h3>
          ${govs.length
            ? `<div class="doc-pills">${govs.map((g) => `<span class="doc-pill ok">${escapeHtml(g)}</span>`).join('')}</div>`
            : '<div class="crm-empty">مفيش نطاق خدمة متسجل في إعدادات المنصة.</div>'}
          ${coverage.noticeTextAr ? `<p class="text-muted" style="font-size:12.5px;margin:10px 0 0">${escapeHtml(coverage.noticeTextAr)}</p>` : ''}
        </div>
      </div>

      <div class="crm-card mt-16">
        <div class="text-muted" style="font-size:12px">المصدر: <span dir="ltr">${escapeHtml(contact.source || `${CRM_CONFIG.platformUrl}js/config.js`)}</span> · اتقرأ ${escapeHtml(loadedAt)}</div>
      </div>`;

    document.getElementById('refresh-contact')?.addEventListener('click', async () => {
      showToast('بيقرأ إعدادات المنصة...', 'info');
      state.platformContact = await loadPlatformContact(CRM_CONFIG.platformUrl);
      state.platformSettings = await loadPlatformSettings(supabase);
      render();
    });
  }

  function renderRoleView(role) {
    const label = role === 'physiotherapist' ? 'العلاج الطبيعي' : 'التمريض';
    const list = state.providers.filter((p) => p.role === role);
    const duplicates = duplicatePhones(state.providers);
    const byGov = new Map();
    for (const provider of list) {
      const key = provider.govKey || UNASSIGNED_KEY;
      if (!byGov.has(key)) byGov.set(key, { name: provider.govKey ? govDisplayName(provider.governorate) : 'بدون محافظة', providers: [] });
      byGov.get(key).providers.push(provider);
    }
    const groups = [...byGov.values()].sort((a, b) => b.providers.length - a.providers.length);
    const approved = list.filter((p) => p.statusKey === 'approved').length;
    const active = list.filter((p) => p.providerActive !== false).length;
    const males = list.filter((p) => p.gender === 'male').length;
    const females = list.filter((p) => p.gender === 'female').length;
    const unknown = list.filter((p) => p.role === 'nurse' && !p.gender).length;

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <h3 class="crm-card-title" style="margin:0">${escapeHtml(label)} — كل المحافظات</h3>
            <div class="text-muted" style="font-size:13px">
              ${formatNumber(list.length)} مقدم · ${formatNumber(active)} مفعّل · ${formatNumber(approved)} معتمد
              ${role === 'nurse' ? ` · ${formatNumber(males)} ذكر · ${formatNumber(females)} أنثى · ${formatNumber(unknown)} جنس غير مسجل` : ''}
            </div>
          </div>
          ${can('act.export') ? `<button type="button" class="btn btn-sm btn-outline" id="export-role">⬇️ تصدير Excel</button>` : ''}
        </div>
      </div>
      ${groups.map((group) => `
        <div class="search-group">
          <div class="search-group-head">
            <h3>${escapeHtml(group.name)}</h3>
            <span class="crm-pill">${formatNumber(group.providers.length)}</span>
          </div>
          <div class="crm-card">${renderNameList(state, group.providers, 'مفيش حد.')}</div>
        </div>`).join('') || '<div class="crm-card"><div class="crm-empty">مفيش حد في القسم ده.</div></div>'}`;

    viewEl.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEdit(btn.dataset.edit)));
    document.getElementById('export-role')?.addEventListener('click', () => exportProviders(list, role));
  }

  function renderPatientsView() {
    const rows = state.patients.filter((p) => {
      if (!state.query.trim()) return true;
      const q = state.query.trim().toLowerCase();
      return [p.full_name, p.phone, p.city, p.governorate].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
    const byGov = new Map();
    for (const patient of state.patients) {
      const key = govKey(patient.governorate) || UNASSIGNED_KEY;
      byGov.set(key, (byGov.get(key) || 0) + 1);
    }

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <h3 class="crm-card-title" style="margin:0">المرضى</h3>
            <div class="text-muted" style="font-size:13px">${formatNumber(state.patients.length)} حساب مريض على المنصة · ${formatNumber(byGov.size)} محافظة</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="export-patients">⬇️ تصدير Excel</button>
        </div>
        <div class="flex-gap" style="margin-top:10px">
          ${[...byGov.entries()].map(([key, n]) => `<span class="crm-pill">${escapeHtml(key === UNASSIGNED_KEY ? 'بدون محافظة' : govDisplayName(key))}: ${formatNumber(n)}</span>`).join('')}
        </div>
      </div>
      <div class="crm-card">
        <div class="text-muted" style="font-size:12px;margin-bottom:10px">المبالغ من كل حجز زي ما اتسجلت وقت الحجز. النسبة اللي جنب كل اسم هي نسبته الحالية: الخاصة لو محددة له، وإلا النسبة العامة من إعدادات المنصة — وتغييرها بيسري على الحجوزات الجديدة، مش بيرجع يغيّر القديمة.</div>
        <ul class="name-list">
          ${rows.map((pt) => `
            <li class="name-item">
              <button type="button" class="name-button" data-open-patient="${escapeHtml(pt.id)}">
                <span class="name-text">${escapeHtml(pt.full_name || '(بدون اسم)')}</span>
                <span class="name-marks">
                  <span class="marker marker-unknown">${escapeHtml(pt.governorate || 'بدون محافظة')}</span>
                  <span class="marker marker-${pt.suspended_at ? 'off' : 'on'}">${pt.suspended_at ? 'موقوف' : 'مفعّل'}</span>
                </span>
              </button>
            </li>`).join('') || '<li class="crm-empty">مفيش مرضى مطابقين.</li>'}
        </ul>
      </div>`;

    document.getElementById('export-patients')?.addEventListener('click', () => {
      downloadCsv('reaya-patients.csv', rows.map((p) => ({
        'الاسم': p.full_name || '', 'الهاتف': p.phone || '', 'المحافظة': p.governorate || '',
        'المدينة': p.city || '', 'الحالة': p.suspended_at ? 'موقوف' : (p.is_active === false ? 'غير مفعّل' : 'مفعّل'),
        'انضم': p.created_at || '',
      })));
    });
  }

  function openPerson(providerId) {
    state.detailId = providerId;
    state.view = 'detail';
    navEl?.querySelectorAll('[data-view]').forEach((item) => item.classList.remove('active'));
    render();
  }

  function renderDetailView() {
    const provider = state.providers.find((p) => p.id === state.detailId);
    if (!provider) { viewEl.innerHTML = '<div class="crm-card"><div class="crm-empty">مش لاقي المقدم ده.</div></div>'; return; }
    const bookings = providerBookings(state, provider).sort((a, b) => String(b.visit_date || '').localeCompare(String(a.visit_date || '')));
    const money = earningsOf(bookings);
    const live = availabilityOf(state, provider);
    const wa = whatsappHref(provider, state.platformContact?.whatsapp);
    const generalRate = state.platformSettings?.commission_rate?.rate ?? state.platformSettings?.platform_commission?.rate ?? null;
    const effectiveRate = provider.commissionRate !== null ? provider.commissionRate : generalRate;
    const differentRate = bookings.filter((b) => b.commission_rate !== null && b.commission_rate !== undefined
      && effectiveRate !== null && Number(b.commission_rate) !== Number(effectiveRate)).length;
    const availabilityRows = state.data.availability.filter((row) => row.nurse_id === provider.rowId);

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <button type="button" class="btn btn-sm btn-outline" id="back-list">→ رجوع للقايمة</button>
            <h3 style="margin:10px 0 2px;font-size:20px">${escapeHtml(provider.name)}</h3>
            <div class="text-muted" style="font-size:13px">
              ${escapeHtml(ROLE_LABELS[provider.role]?.ar || provider.role)}
              ${provider.gender ? ` · ${provider.gender === 'male' ? 'ذكر' : 'أنثى'}` : ''}
              · ${escapeHtml(provider.governorate || 'بدون محافظة')}${provider.city ? ` — ${escapeHtml(provider.city)}` : ''}
            </div>
          </div>
          <div class="flex-gap">
            ${availabilityMark(state, provider)}
            ${can('act.availability.set') ? `<button type="button" class="btn btn-sm btn-primary" id="toggle-availability">${live === true ? 'خلّيه مش متوفر' : 'علّمه متوفر دلوقتي'}</button>` : ''}
            ${wa ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(wa)}" target="_blank" rel="noopener" title="فتح واتساب المنصة برسالة جاهزة">واتساب المنصة</a>` : ''}
            ${can('act.provider.edit') ? `<button type="button" class="btn btn-sm btn-outline" data-edit="${escapeHtml(provider.id)}">تعديل البيانات</button>` : ''}
          </div>
        </div>
      </div>

      <div class="crm-grid crm-grid-4 mb-16">
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">حجوزات</div><div class="crm-kpi-value">${formatNumber(bookings.length)}</div></div>
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">مكتملة</div><div class="crm-kpi-value">${formatNumber(money.completedCount)}</div></div>
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">إجمالي (مكتمل)</div><div class="crm-kpi-value">${escapeHtml(money0(money.gross))}</div></div>
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">عمولة المنصة</div><div class="crm-kpi-value">${escapeHtml(money0(money.commission))}</div></div>
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">صافي المقدم</div><div class="crm-kpi-value">${escapeHtml(money0(money.net))}</div></div>
        <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">محصّل فعلياً</div><div class="crm-kpi-value text-success">${escapeHtml(money0(money.collected))}</div></div>
      </div>

      <div class="crm-grid crm-grid-2">
        <div class="crm-card">
          <h3 class="crm-card-title">البيانات</h3>
          <div class="provider-lines">
            <div class="provider-line"><span class="k">الهاتف</span><span class="v" dir="ltr">${escapeHtml(provider.phone || '—')}</span></div>
            <div class="provider-line"><span class="k">الإيميل</span><span class="v" dir="ltr">${escapeHtml(provider.email || '—')}</span></div>
            <div class="provider-line"><span class="k">التخصص</span><span class="v">${escapeHtml(provider.specialization || '—')}</span></div>
            <div class="provider-line"><span class="k">${provider.role === 'physiotherapist' ? 'سعر الجلسة' : 'سعر الزيارة'}</span><span class="v">${escapeHtml(formatEGP(provider.price))}</span></div>
            <div class="provider-line"><span class="k">سنوات الخبرة</span><span class="v">${provider.experienceYears ?? '—'}</span></div>
            <div class="provider-line"><span class="k">العقد</span><span class="v">${escapeHtml(provider.contractLabel)}</span></div>
            <div class="provider-line"><span class="k">الحساب</span><span class="v">${provider.providerActive === false ? 'غير مفعّل' : 'مفعّل'}</span></div>
            <div class="provider-line"><span class="k">انضم</span><span class="v">${escapeHtml(formatDate(provider.joinedAt))}</span></div>
            <div class="provider-line"><span class="k">ترخيص</span><span class="v">${escapeHtml(provider.licenseNumber || '—')}</span></div>
          </div>
        </div>

        <div class="crm-card">
          <h3 class="crm-card-title">المستندات (${formatNumber(provider.docs.total)})</h3>
          <div class="doc-pills">${docPills(provider.docs)}</div>
          <h3 class="crm-card-title" style="margin-top:16px">التوفر</h3>
          ${availabilityRows.length
            ? `<ul class="plain-list">${availabilityRows.map((row) => `<li>يوم ${row.day_of_week} · ${escapeHtml(row.start_time || '')}–${escapeHtml(row.end_time || '')} · ${row.is_available ? 'متاح' : 'غير متاح'}</li>`).join('')}</ul>`
            : '<p class="text-muted" style="margin:0;font-size:13px">مفيش جدول توفر أسبوعي متسجل للمقدم ده في قاعدة البيانات. الحالة الحالية اللي فوق هي اللي بتتضبط من هنا.</p>'}
        </div>
      </div>

      <div class="crm-card mt-16">
        <h3 class="crm-card-title">العمولة</h3>
        <div class="crm-grid crm-grid-2">
          <div class="provider-lines">
            <div class="provider-line"><span class="k">نسبة المقدم</span><span class="v">${provider.commissionRate !== null ? `${escapeHtml(String(provider.commissionRate))}%` : 'النسبة العامة'}</span></div>
            <div class="provider-line"><span class="k">النسبة العامة للمنصة</span><span class="v">${generalRate !== null ? `${escapeHtml(String(generalRate))}%` : 'غير مسجلة'}</span></div>
            <div class="provider-line"><span class="k">عمولة الحجوزات المكتملة</span><span class="v">${escapeHtml(formatEGP(money.commission))}</span></div>
            <div class="provider-line"><span class="k">عدد الحجوزات بنسبة مختلفة</span><span class="v">${formatNumber(differentRate)}</span></div>
          </div>
          <div>
            ${can('act.commission.set') ? `<form id="commission-form" class="flex-gap" style="align-items:flex-end;gap:8px;flex-wrap:wrap">
              <div class="crm-field" style="margin:0"><label>نسبة العمولة للمقدم ده %</label>
                <input class="crm-input" type="number" min="0" max="100" step="0.5" name="rate" value="${provider.commissionRate ?? ''}" placeholder="${generalRate ?? ''}" style="max-width:150px" /></div>
              <button class="btn btn-sm btn-primary" type="submit">حفظ النسبة</button>
              <button class="btn btn-sm btn-outline" type="button" id="commission-reset">رجوع للنسبة العامة</button>
            </form>` : '<div class="text-muted" style="font-size:12.5px">مش مصرح لك بتعديل نسبة العمولة.</div>'}
            <p class="text-muted" style="font-size:12px;margin:10px 0 0">دي إعداد بتملكه إنت، مش رقم محسوب. الحجوزات القديمة بتحتفظ بالنسبة اللي اتسجلت وقتها، والتغيير بيسري على الحجوزات الجديدة.</p>
          </div>
        </div>
      </div>

      <div class="crm-card mt-16">
        <h3 class="crm-card-title">الحجوزات (${formatNumber(bookings.length)})</h3>
        ${bookings.length ? `<div class="crm-table-wrap"><table class="crm-table">
          <thead><tr><th>التاريخ</th><th>الميعاد</th><th>الحضور الفعلي</th><th>الانتهاء الفعلي</th><th>الحالة</th><th>الإجمالي</th><th>العمولة</th><th>الصافي</th><th>الدفع</th></tr></thead>
          <tbody>${bookings.slice(0, 40).map((b) => {
            const times = state.visitTimes.get(b.id) || {};
            return `<tr>
            <td>${escapeHtml(b.visit_date || '')}</td>
            <td dir="ltr">${escapeHtml([b.start_time, b.end_time].filter(Boolean).join(' → ') || '—')}</td>
            <td dir="ltr">${times.start ? escapeHtml(clockOf(times.start)) : '<span class="text-muted">مش متسجل</span>'}</td>
            <td dir="ltr">${times.end ? escapeHtml(clockOf(times.end)) : '<span class="text-muted">مش متسجل</span>'}</td>
            <td>${escapeHtml(b.status || '')}</td>
            <td>${escapeHtml(formatEGP(b.total_price || b.price))}</td>
            <td>${escapeHtml(formatEGP(b.commission_amount))}</td>
            <td>${escapeHtml(formatEGP(b.nurse_net_amount))}</td>
            <td>${escapeHtml(b.payment_status || '—')}</td>
          </tr>`;
          }).join('')}</tbody></table></div>` : '<div class="crm-empty">مفيش حجوزات مسجلة للمقدم ده.</div>'}
      </div>`;

    document.getElementById('back-list')?.addEventListener('click', () => { state.view = 'providers'; setView('providers'); });
    document.getElementById('toggle-availability')?.addEventListener('click', async () => {
      const next = live !== true;
      try {
        await saveLiveStatus(supabase, provider.id, next, actor.id);
        await logAudit(supabase, actor, { action: next ? 'availability.on' : 'availability.off', entity: 'provider_live_status', entityId: provider.id, entityLabel: provider.name, details: { is_available: next } });
        state.liveStatus.set(provider.id, { user_id: provider.id, is_available: next });
        showToast(next ? 'اتسجل متوفر دلوقتي' : 'اتسجل مش متوفر', 'success');
        render();
      } catch (err) { showToast(`تعذر الحفظ: ${err.message || err}`, 'error'); }
    });
    viewEl.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEdit(btn.dataset.edit)));

    const saveRate = async (rate) => {
      try {
        await saveCommission(supabase, provider.role, provider.rowId || provider.id, rate);
        await logAudit(supabase, actor, {
          action: 'commission.set', entity: provider.role === 'physiotherapist' ? 'physiotherapist_profiles' : 'nurse_profiles',
          entityId: provider.rowId || provider.id, entityLabel: provider.name,
          details: { from: provider.commissionRate, to: rate },
        });
        showToast(rate === null ? 'رجعت للنسبة العامة' : `اتحفظت النسبة ${rate}%`, 'success');
        await reload();
      } catch (err) { showToast(`تعذر الحفظ: ${err.message || err}`, 'error'); }
    };
    document.getElementById('commission-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = new FormData(event.target).get('rate');
      if (raw === '' || raw === null) { saveRate(null); return; }
      const rate = Number(raw);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) { showToast('النسبة لازم تكون بين 0 و100', 'error'); return; }
      saveRate(rate);
    });
    document.getElementById('commission-reset')?.addEventListener('click', () => saveRate(null));
  }

  function openPatient(patient) {
    const bookings = state.data.bookings.filter((b) => b.patient_id === patient.id);
    const money = bookings.reduce((sum, b) => sum + Number(b.total_price || b.price || 0), 0);
    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <button type="button" class="btn btn-sm btn-outline" id="back-patients">→ رجوع للمرضى</button>
        <h3 style="margin:10px 0 2px;font-size:20px">${escapeHtml(patient.full_name || '(بدون اسم)')}</h3>
        <div class="text-muted" style="font-size:13px">مريض · ${escapeHtml(patient.governorate || 'بدون محافظة')}${patient.city ? ` — ${escapeHtml(patient.city)}` : ''}</div>
      </div>
      <div class="crm-grid crm-grid-2">
        <div class="crm-card">
          <h3 class="crm-card-title">البيانات</h3>
          <div class="provider-lines">
            <div class="provider-line"><span class="k">الهاتف</span><span class="v" dir="ltr">${escapeHtml(patient.phone || '—')}</span></div>
            <div class="provider-line"><span class="k">الإيميل</span><span class="v" dir="ltr">${escapeHtml(patient.email || '—')}</span></div>
            <div class="provider-line"><span class="k">الحساب</span><span class="v">${patient.suspended_at ? 'موقوف' : (patient.is_active === false ? 'غير مفعّل' : 'مفعّل')}</span></div>
            <div class="provider-line"><span class="k">انضم</span><span class="v">${escapeHtml(formatDate(patient.created_at))}</span></div>
          </div>
        </div>
        <div class="crm-card">
          <h3 class="crm-card-title">الحجوزات (${formatNumber(bookings.length)})</h3>
          <p class="text-muted" style="margin:0 0 8px;font-size:13px">إجمالي قيمة الحجوزات: ${escapeHtml(formatEGP(money))}</p>
          ${bookings.length ? `<ul class="plain-list">${bookings.slice(0, 20).map((b) => {
            const times = state.visitTimes.get(b.id) || {};
            const actual = times.start || times.end
              ? ` · حضور ${escapeHtml(times.start ? clockOf(times.start) : '—')} · انتهاء ${escapeHtml(times.end ? clockOf(times.end) : '—')}`
              : ' · مفيش وقت زيارة متسجل';
            return `<li>${escapeHtml(b.visit_date || '')} · ${escapeHtml(b.status || '')} · ${escapeHtml(formatEGP(b.total_price || b.price))}${actual}</li>`;
          }).join('')}</ul>` : '<div class="crm-empty">مفيش حجوزات للمريض ده.</div>'}
        </div>
      </div>`;
    document.getElementById('back-patients')?.addEventListener('click', () => setView('patients'));
  }

  function renderRevenueView() {
    const inRange = (booking) => {
      const day = String(booking.visit_date || booking.created_at || '').slice(0, 10);
      if (state.revenueFrom && day < state.revenueFrom) return false;
      if (state.revenueTo && day > state.revenueTo) return false;
      return true;
    };
    const generalRate = state.platformSettings?.commission_rate?.rate ?? state.platformSettings?.platform_commission?.rate ?? null;
    const rows = state.providers.map((provider) => {
      const bookings = providerBookings(state, provider).filter(inRange);
      return { provider, money: earningsOf(bookings), count: bookings.length };
    }).sort((a, b) => b.money.gross - a.money.gross);
    const totals = rows.reduce((acc, row) => ({
      gross: acc.gross + row.money.gross,
      commission: acc.commission + row.money.commission,
      net: acc.net + row.money.net,
      collected: acc.collected + row.money.collected,
      completed: acc.completed + row.money.completedCount,
    }), { gross: 0, commission: 0, net: 0, collected: 0, completed: 0 });

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between;flex-wrap:wrap;gap:12px">
          <div>
            <h3 class="crm-card-title" style="margin:0">الإيرادات</h3>
            <div class="text-muted" style="font-size:13px">من الحجوزات الحقيقية — المكتملة بس هي اللي بتتحسب إيراد، والمحصّل هو المدفوع فعلاً</div>
          </div>
          <div class="flex-gap">
            <input type="date" class="crm-input" id="rev-from" value="${escapeHtml(state.revenueFrom)}" style="max-width:160px" />
            <input type="date" class="crm-input" id="rev-to" value="${escapeHtml(state.revenueTo)}" style="max-width:160px" />
            ${can('act.export') ? `<button type="button" class="btn btn-sm btn-outline" id="export-revenue">⬇️ تصدير Excel</button>` : ''}
          </div>
        </div>
        <div class="crm-grid crm-grid-4" style="margin-top:14px">
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">إجمالي مكتمل</div><div class="crm-kpi-value">${escapeHtml(money0(totals.gross))}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">عمولة المنصة</div><div class="crm-kpi-value">${escapeHtml(money0(totals.commission))}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">صافي المقدمين</div><div class="crm-kpi-value">${escapeHtml(money0(totals.net))}</div></div>
          <div class="crm-card crm-kpi-card"><div class="crm-kpi-label">محصّل فعلياً</div><div class="crm-kpi-value text-success">${escapeHtml(money0(totals.collected))}</div></div>
        </div>
      </div>
      <div class="crm-card">
        <div class="text-muted" style="font-size:12px;margin-bottom:10px">المبالغ من كل حجز زي ما اتسجلت وقت الحجز. النسبة اللي جنب كل اسم هي نسبته الحالية: الخاصة لو محددة له، وإلا النسبة العامة من إعدادات المنصة — وتغييرها بيسري على الحجوزات الجديدة، مش بيرجع يغيّر القديمة.</div>
        <ul class="name-list">
          ${rows.map(({ provider, money }) => `
            <li class="name-item">
              <button type="button" class="name-button" data-open="${escapeHtml(provider.id)}">
                <span class="name-text">${escapeHtml(provider.name)}</span>
                <span class="name-marks">
                  <span class="marker marker-unknown">${escapeHtml(provider.governorate || 'بدون محافظة')}</span>
                  <span class="marker marker-on">${escapeHtml(money0(money.gross))}</span>
                  <span class="marker marker-unknown">${provider.commissionRate !== null ? `${escapeHtml(String(provider.commissionRate))}%` : (generalRate !== null ? `${escapeHtml(String(generalRate))}% (عامة)` : 'نسبة غير مسجلة')}</span>
                  <span class="marker marker-wait">عمولة ${escapeHtml(money0(money.commission))}</span>
                  <span class="marker marker-off">صافي ${escapeHtml(money0(money.net))}</span>
                </span>
              </button>
            </li>`).join('')}
        </ul>
      </div>`;

    const rerender = () => {
      state.revenueFrom = document.getElementById('rev-from')?.value || '';
      state.revenueTo = document.getElementById('rev-to')?.value || '';
      render();
    };
    document.getElementById('rev-from')?.addEventListener('change', rerender);
    document.getElementById('rev-to')?.addEventListener('change', rerender);
    document.getElementById('export-revenue')?.addEventListener('click', () => {
      downloadCsv('reaya-revenue.csv', rows.map(({ provider, money, count }) => ({
        'المقدم': provider.name, 'الدور': provider.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض',
        'المحافظة': provider.governorate || '', 'حجوزات': count, 'مكتملة': money.completedCount,
        'إجمالي مكتمل': Math.round(money.gross), 'عمولة المنصة': Math.round(money.commission),
        'صافي المقدم': Math.round(money.net), 'محصّل': Math.round(money.collected),
      })));
    });
  }

  function renderCoverageView() {
    const byGov = new Map();
    const ensure = (key, name) => {
      if (!byGov.has(key)) byGov.set(key, { key, name, providers: 0, active: 0, bookings: 0, pending: 0, accepted: 0, completed: 0, cancelled: 0, rejected: 0, revenue: 0 });
      return byGov.get(key);
    };
    for (const group of state.groups) ensure(group.key, group.name).providers = group.counts.all;
    for (const group of state.groups) ensure(group.key, group.name).active = group.counts.active;
    for (const booking of state.data.bookings) {
      const key = govKey(booking.governorate) || UNASSIGNED_KEY;
      const row = ensure(key, booking.governorate ? govDisplayName(booking.governorate) : 'بدون محافظة');
      row.bookings += 1;
      const status = String(booking.status || '').toLowerCase();
      if (status === 'pending') row.pending += 1;
      else if (status === 'accepted' || status === 'in_progress') row.accepted += 1;
      else if (status === 'completed') { row.completed += 1; row.revenue += Number(booking.total_price || booking.price || 0); }
      else if (status === 'cancelled') row.cancelled += 1;
      else if (status === 'rejected') row.rejected += 1;
    }
    const rows = [...byGov.values()].sort((a, b) => b.bookings - a.bookings);

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <h3 class="crm-card-title" style="margin:0">الطلبات والتغطية لكل محافظة</h3>
            <div class="text-muted" style="font-size:13px">${formatNumber(state.data.bookings.length)} طلب على المنصة · ${formatNumber(rows.reduce((s, r) => s + r.pending, 0))} طلب لسه معلّق</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="export-coverage">⬇️ تصدير Excel</button>
        </div>
      </div>
      <div class="crm-card">
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead><tr><th>المحافظة</th><th>مقدمون</th><th>مفعّلون</th><th>طلبات</th><th>معلّقة</th><th>مقبولة/جارية</th><th>مكتملة</th><th>ملغية</th><th>مرفوضة</th><th>تغطية</th></tr></thead>
            <tbody>
              ${rows.map((r) => {
                const coverage = r.bookings ? Math.round((r.completed + r.accepted) / r.bookings * 100) : 0;
                return `<tr>
                  <td><strong>${escapeHtml(r.name)}</strong></td>
                  <td>${formatNumber(r.providers)}</td>
                  <td>${formatNumber(r.active)}</td>
                  <td>${formatNumber(r.bookings)}</td>
                  <td class="${r.pending ? 'text-warning' : ''}">${formatNumber(r.pending)}</td>
                  <td>${formatNumber(r.accepted)}</td>
                  <td>${formatNumber(r.completed)}</td>
                  <td>${formatNumber(r.cancelled)}</td>
                  <td class="${r.rejected ? 'text-danger' : ''}">${formatNumber(r.rejected)}</td>
                  <td style="min-width:120px">
                    <div class="crm-bar-track"><div class="crm-bar-fill" style="width:${coverage}%"></div></div>
                    <span class="text-muted" style="font-size:11px">${coverage}%</span>
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;

    document.getElementById('export-coverage')?.addEventListener('click', () => {
      downloadCsv('reaya-coverage.csv', rows.map((r) => ({
        'المحافظة': r.name, 'مقدمون': r.providers, 'مفعّلون': r.active, 'طلبات': r.bookings,
        'معلقة': r.pending, 'مقبولة': r.accepted, 'مكتملة': r.completed, 'ملغية': r.cancelled, 'مرفوضة': r.rejected,
        'إيراد مكتمل': Math.round(r.revenue),
      })));
    });
  }

  function renderAvailabilityView() {
    const byNurse = groupBy(state.data.availability, 'nurse_id');
    const rows = state.groups.map((group) => {
      const nurses = group.providers.filter((p) => p.role === 'nurse' && p.rowId);
      const withSlots = nurses.filter((p) => (byNurse.get(p.rowId) || []).length > 0);
      const slots = nurses.reduce((sum, p) => sum + (byNurse.get(p.rowId) || []).filter((s) => s.is_available).length, 0);
      return { group, nurses: nurses.length, withSlots: withSlots.length, slots };
    });

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <h3 class="crm-card-title" style="margin:0 0 4px">التوفر الأسبوعي لكل محافظة</h3>
        <div class="text-muted" style="font-size:13px">من جدول nurse_availability — ${formatNumber(state.data.availability.length)} فترة متسجلة على المنصة كلها</div>
      </div>
      <div class="crm-card">
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead><tr><th>المحافظة</th><th>ممرضون</th><th>لهم جدول</th><th>فترات متاحة</th><th>بدون جدول</th></tr></thead>
            <tbody>
              ${rows.map((r) => `<tr>
                <td><strong>${escapeHtml(r.group.name)}</strong></td>
                <td>${formatNumber(r.nurses)}</td>
                <td>${formatNumber(r.withSlots)}</td>
                <td>${formatNumber(r.slots)}</td>
                <td class="${r.nurses - r.withSlots ? 'text-warning' : ''}">${formatNumber(r.nurses - r.withSlots)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        ${state.data.availability.length ? '' : '<div class="crm-alert crm-alert-warning" style="margin:14px 0 0">مفيش أي فترات توفر مسجلة على المنصة لسه، فكل الممرضين ظاهرين «بدون جدول». الجدول موجود في قاعدة البيانات وجاهز، بس محتاج يتسجل من صفحة الممرض.</div>'}
      </div>`;
  }

  function collectIssues() {
    const issues = [];
    const duplicates = duplicatePhones(state.providers);
    for (const p of state.providers) {
      if (!p.hasProfile) issues.push({ type: 'ملف مقدم خدمة ناقص', provider: p, detail: 'الحساب دوره مقدم خدمة لكن مفيش صف في جدول الملفات' });
      if (!p.phone) issues.push({ type: 'بدون رقم هاتف', provider: p, detail: '' });
      if (!p.governorate) issues.push({ type: 'بدون محافظة', provider: p, detail: '' });
      if (p.role === 'nurse' && !p.gender) issues.push({ type: 'الجنس غير مسجل', provider: p, detail: '' });
      if (p.statusKey === 'approved' && p.providerActive === false) issues.push({ type: 'معتمد وغير مفعّل', provider: p, detail: 'لن يستقبل حجوزات' });
      if (p.hasProfile && p.docs.total === 0) issues.push({ type: 'بدون مستندات', provider: p, detail: '' });
      if (p.statusKey === 'approved' && p.docs.approved === 0) issues.push({ type: 'معتمد بدون مستند معتمد', provider: p, detail: '' });
      if (p.phone) {
        const key = p.phone.replace(/\D/g, '').slice(-10);
        if ((duplicates.get(key) || 0) > 1) issues.push({ type: 'رقم هاتف مكرر', provider: p, detail: p.phone });
      }
    }
    return issues;
  }

  function renderQualityView() {
    const issues = collectIssues();
    const counts = new Map();
    for (const issue of issues) counts.set(issue.type, (counts.get(issue.type) || 0) + 1);

    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <h3 class="crm-card-title" style="margin:0">جودة البيانات</h3>
            <div class="text-muted" style="font-size:13px">${formatNumber(issues.length)} ملاحظة على ${formatNumber(state.providers.length)} مقدم خدمة</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="export-quality">⬇️ تصدير Excel</button>
        </div>
        <div class="flex-gap" style="margin-top:12px">
          ${[...counts.entries()].map(([type, n]) => `<span class="crm-pill">${escapeHtml(type)}: ${formatNumber(n)}</span>`).join('')}
        </div>
      </div>
      <div class="crm-card">
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead><tr><th>الملاحظة</th><th>المقدم</th><th>المحافظة</th><th>الدور</th><th>تفاصيل</th><th></th></tr></thead>
            <tbody>
              ${issues.length ? issues.map((issue) => `<tr>
                <td>${escapeHtml(issue.type)}</td>
                <td>${escapeHtml(issue.provider.name)}</td>
                <td>${escapeHtml(issue.provider.governorate || '—')}</td>
                <td>${issue.provider.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض'}</td>
                <td class="text-muted">${escapeHtml(issue.detail || '—')}</td>
                <td><button class="btn btn-sm btn-outline" data-edit="${escapeHtml(issue.provider.id)}">تعديل</button></td>
              </tr>`).join('') : '<tr><td colspan="6" class="crm-empty">مفيش ملاحظات.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    viewEl.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEdit(btn.dataset.edit)));
    document.getElementById('export-quality')?.addEventListener('click', () => {
      downloadCsv('reaya-data-quality.csv', issues.map((issue) => ({
        'الملاحظة': issue.type, 'المقدم': issue.provider.name, 'المحافظة': issue.provider.governorate || '',
        'المدينة': issue.provider.city || '', 'الدور': issue.provider.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض',
        'تفاصيل': issue.detail || '',
      })));
    });
  }

  function renderAuditView() {
    viewEl.innerHTML = `
      <div class="crm-card mb-16">
        <div class="flex-gap" style="justify-content:space-between">
          <div>
            <h3 class="crm-card-title" style="margin:0">سجل التغييرات</h3>
            <div class="text-muted" style="font-size:13px">كل تعديل اتعمل من الـCRM، مين عمله وامتى</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="export-audit">⬇️ تصدير Excel</button>
        </div>
      </div>
      <div class="crm-card">
        <div class="crm-table-wrap">
          <table class="crm-table">
            <thead><tr><th>الوقت</th><th>اللي عمله</th><th>الإجراء</th><th>على مين</th><th>تفاصيل</th></tr></thead>
            <tbody>
              ${state.audit.length ? state.audit.map((row) => `<tr>
                <td>${escapeHtml(new Date(row.created_at).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }))}</td>
                <td>${escapeHtml(row.actor_name || '—')}</td>
                <td>${escapeHtml(row.action)}</td>
                <td>${escapeHtml(row.entity_label || '—')}</td>
                <td class="text-muted" style="font-size:11.5px">${escapeHtml(JSON.stringify(row.details || {}))}</td>
              </tr>`).join('') : '<tr><td colspan="5" class="crm-empty">مفيش تغييرات مسجلة لسه.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    document.getElementById('export-audit')?.addEventListener('click', () => {
      downloadCsv('reaya-audit-log.csv', state.audit.map((row) => ({
        'الوقت': row.created_at, 'اللي عمله': row.actor_name || '', 'الإجراء': row.action,
        'الجدول': row.entity, 'على مين': row.entity_label || '', 'تفاصيل': JSON.stringify(row.details || {}),
      })));
    });
  }

  /* ------------------------------ edit modal ------------------------------ */

  function openEdit(providerId) {
    const provider = state.providers.find((p) => p.id === providerId);
    if (!provider) return;

    const overlay = document.createElement('div');
    overlay.className = 'crm-modal';
    overlay.innerHTML = `
      <div class="crm-modal-card">
        <div class="flex-gap" style="justify-content:space-between;margin-bottom:12px">
          <h3 class="crm-card-title" style="margin:0">تعديل بيانات ${escapeHtml(provider.name)}</h3>
          <button type="button" class="btn btn-sm btn-ghost" data-close>✕</button>
        </div>
        <form class="crm-form-grid" id="edit-form">
          <div class="crm-field"><label>الجنس</label>
            <select class="crm-select" name="gender">
              <option value="">غير مسجل</option>
              <option value="male" ${provider.gender === 'male' ? 'selected' : ''}>ذكر</option>
              <option value="female" ${provider.gender === 'female' ? 'selected' : ''}>أنثى</option>
            </select>
          </div>
          <div class="crm-field"><label>المحافظة</label>
            <select class="crm-select" name="governorate">
              <option value="">بدون</option>
              ${CANONICAL_GOVERNORATES.map((gov) => `<option value="${escapeHtml(gov)}" ${govKey(gov) === provider.govKey ? 'selected' : ''}>${escapeHtml(gov)}</option>`).join('')}
            </select>
          </div>
          <div class="crm-field"><label>المدينة</label><input class="crm-input" name="city" value="${escapeHtml(provider.city || '')}" /></div>
          <div class="crm-field"><label>${provider.role === 'physiotherapist' ? 'سعر الجلسة' : 'سعر الزيارة'}</label>
            <input class="crm-input" type="number" min="0" step="0.01" name="price" value="${provider.price ?? ''}" />
          </div>
          <div class="crm-field"><label>حالة التحقق</label>
            <select class="crm-select" name="verification_status">
              ${['pending', 'approved', 'rejected', 'suspended'].map((s) => `<option value="${s}" ${provider.statusKey === s ? 'selected' : ''}>${VERIFICATION_STATUS[s].ar}</option>`).join('')}
            </select>
          </div>
          <div class="crm-field"><label>الحساب مفعّل؟</label>
            <select class="crm-select" name="is_active">
              <option value="true" ${provider.providerActive !== false ? 'selected' : ''}>مفعّل</option>
              <option value="false" ${provider.providerActive === false ? 'selected' : ''}>موقوف</option>
            </select>
          </div>
          <div class="crm-field" style="grid-column:1/-1"><label>سبب التغيير (اختياري، بيتسجل في السجل)</label>
            <input class="crm-input" name="reason" placeholder="مثال: تصحيح محافظة بعد مكالمة" />
          </div>
          <div class="flex-gap" style="grid-column:1/-1;justify-content:flex-end">
            <button type="button" class="btn btn-outline" data-close>إلغاء</button>
            <button type="submit" class="btn btn-primary">حفظ</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', () => overlay.remove()));

    overlay.querySelector('#edit-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const nextGender = String(form.get('gender') || '') || null;
      const nextGov = String(form.get('governorate') || '');
      const nextCity = String(form.get('city') || '').trim();
      const nextPrice = form.get('price') === '' ? null : Number(form.get('price'));
      const nextStatus = String(form.get('verification_status') || '');
      const nextActive = String(form.get('is_active')) === 'true';
      const reason = String(form.get('reason') || '').trim();

      const changes = {};
      if (nextGender !== (provider.gender || null)) changes.gender = { from: provider.gender, to: nextGender };
      if (govKey(nextGov) !== provider.govKey) changes.governorate = { from: provider.governorate, to: nextGov };
      if (nextCity !== (provider.city || '')) changes.city = { from: provider.city, to: nextCity };
      if (Number(nextPrice ?? -1) !== Number(provider.price ?? -1)) changes.price = { from: provider.price, to: nextPrice };
      if (nextStatus !== provider.statusKey) changes.verification_status = { from: provider.statusKey, to: nextStatus };
      if (nextActive !== (provider.providerActive !== false)) changes.is_active = { from: provider.providerActive, to: nextActive };

      if (!Object.keys(changes).length) { overlay.remove(); showToast('مفيش تغيير', 'info'); return; }

      try {
        const isPhysio = provider.role === 'physiotherapist';
        const rowPatch = {};
        if ('gender' in changes) rowPatch.gender = nextGender;
        if ('governorate' in changes) rowPatch.governorate = nextGov || null;
        if ('city' in changes) rowPatch.city = nextCity || null;
        if ('price' in changes) rowPatch[isPhysio ? 'session_price' : 'visit_price'] = nextPrice;
        if ('verification_status' in changes) {
          rowPatch.verification_status = nextStatus;
          rowPatch.verified = nextStatus === 'approved';
        }
        if ('is_active' in changes) rowPatch.is_active = nextActive;

        if (provider.hasProfile && Object.keys(rowPatch).length) {
          if (isPhysio) await updatePhysio(supabase, provider.rowId, rowPatch);
          else await updateNurse(supabase, provider.rowId, rowPatch);
        }
        const profilePatch = {};
        if ('governorate' in changes) profilePatch.governorate = nextGov || null;
        if ('city' in changes) profilePatch.city = nextCity || null;
        if (Object.keys(profilePatch).length) await updateProfile(supabase, provider.id, profilePatch);

        const action = 'governorate' in changes ? 'provider.move_governorate' : 'provider.update';
        await logAudit(supabase, actor, {
          action,
          entity: isPhysio ? 'physiotherapist_profiles' : 'nurse_profiles',
          entityId: provider.rowId || provider.id,
          entityLabel: `${provider.name} — ${nextGov || 'بدون محافظة'}`,
          details: { changes, reason: reason || null, role: provider.role },
        });

        overlay.remove();
        showToast('تم الحفظ وتسجيل التغيير', 'success');
        await reload();
      } catch (err) {
        showToast(`تعذر الحفظ: ${err.message || err}`, 'error');
      }
    });
  }

  function exportProviders(providers, label) {
    downloadCsv(`reaya-${label || 'providers'}.csv`, providers.map((p) => ({
      'الاسم': p.name, 'الدور': p.role === 'physiotherapist' ? 'علاج طبيعي' : 'تمريض',
      'الجنس': p.gender === 'male' ? 'ذكر' : p.gender === 'female' ? 'أنثى' : '',
      'المحافظة': p.governorate || '', 'المدينة': p.city || '', 'الهاتف': p.phone || '',
      'الحالة': p.status?.ar || '', 'العقد': p.contractLabel || '', 'السعر': p.price ?? '',
      'سنوات الخبرة': p.experienceYears ?? '', 'مستندات': p.docs.total, 'معتمدة': p.docs.approved,
      'معلقة': p.docs.pending, 'مفعّل': p.providerActive === false ? 'لا' : 'نعم', 'انضم': p.joinedAt || '',
    })));
  }

  function renderPinned() {
    const host = document.getElementById('pinned-govs');
    if (!host) return;
    const items = state.pinned.length ? state.pinned : state.groups.filter((g) => g.key !== UNASSIGNED_KEY).map((g) => g.name);
    host.innerHTML = `
      <div class="pinned-head">
        <span>المحافظات المستهدفة</span>
        <button type="button" class="btn btn-sm btn-ghost" id="edit-pinned" title="تعديل">✎</button>
      </div>
      <div class="pinned-list">
        ${items.map((name) => {
          const group = state.groups.find((g) => govKey(g.name) === govKey(name));
          return `<button type="button" class="pinned-item" data-pin="${escapeHtml(name)}">
            <span>${escapeHtml(name)}</span><span class="pinned-count">${formatNumber(group ? group.counts.all : 0)}</span>
          </button>`;
        }).join('')}
      </div>`;
    host.querySelectorAll('[data-pin]').forEach((btn) => btn.addEventListener('click', () => {
      const group = state.groups.find((g) => govKey(g.name) === govKey(btn.dataset.pin));
      state.emptyGovName = group ? null : btn.dataset.pin;
      if (group) { state.selectedKey = group.key; setHashKey(group.key); }
      setView('providers');
    }));
    document.getElementById('edit-pinned')?.addEventListener('click', openPinnedEditor);
  }

  function openPinnedEditor() {
    const current = (state.pinned.length ? state.pinned : state.groups.map((g) => g.name)).filter((n) => n && n !== 'بدون محافظة');
    const options = [...new Set([...CANONICAL_GOVERNORATES, ...state.groups.map((g) => g.name).filter((n) => n !== 'بدون محافظة')])];
    const overlay = document.createElement('div');
    overlay.className = 'crm-modal';
    overlay.innerHTML = `
      <div class="crm-modal-card">
        <div class="flex-gap" style="justify-content:space-between;margin-bottom:12px">
          <h3 class="crm-card-title" style="margin:0">المحافظات المستهدفة</h3>
          <button type="button" class="btn btn-sm btn-ghost" data-close>✕</button>
        </div>
        <p class="text-muted" style="font-size:13px;margin:0 0 12px">اختار المحافظات اللي عايزها مثبتة فوق في القايمة. الاختيار بيتحفظ في قاعدة البيانات.</p>
        <div class="pin-options">
          ${options.map((name) => `<label class="pin-option"><input type="checkbox" value="${escapeHtml(name)}" ${current.some((c) => govKey(c) === govKey(name)) ? 'checked' : ''} /> ${escapeHtml(name)}</label>`).join('')}
        </div>
        <div class="flex-gap" style="justify-content:flex-end;margin-top:14px">
          <button type="button" class="btn btn-outline" data-close>إلغاء</button>
          <button type="button" class="btn btn-primary" id="save-pinned">حفظ</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => overlay.remove()));
    overlay.querySelector('#save-pinned').addEventListener('click', async () => {
      const chosen = [...overlay.querySelectorAll('input[type=checkbox]:checked')].map((i) => i.value);
      try {
        await saveSetting(supabase, 'pinned_governorates', chosen, actor.id);
        await logAudit(supabase, actor, { action: 'settings.pinned_governorates', entity: 'crm_settings', entityId: null, entityLabel: 'المحافظات المستهدفة', details: { pinned: chosen } });
        state.pinned = chosen;
        overlay.remove();
        renderPinned();
        showToast('اتحفظت المحافظات المستهدفة', 'success');
      } catch (err) {
        showToast(`تعذر الحفظ: ${err.message || err}`, 'error');
      }
    });
  }

  function render() {
    if (!state.data) return;
    if (!canView(state.view)) {
      viewEl.innerHTML = `<div class="crm-card"><div class="crm-empty">الحساب اللي داخل مش مصرح له بالشاشة دي.
        <div class="text-muted" style="margin-top:8px;font-size:12.5px">صلاحيتك الحالية: ${escapeHtml(STAFF_ROLES[access.role]?.label || access.role || 'غير محدد')} — كلم مدير النظام لو محتاج وصول.</div></div></div>`;
      return;
    }
    if (state.view === 'providers') renderProvidersView();
    else if (state.view === 'nursing') renderRoleView('nurse');
    else if (state.view === 'physio') renderRoleView('physiotherapist');
    else if (state.view === 'patients') renderPatientsView();
    else if (state.view === 'revenue') renderRevenueView();
    else if (state.view === 'detail') renderDetailView();
    else if (state.view === 'documents') renderDocumentsView();
    else if (state.view === 'contact') renderContactView();
    else if (state.view === 'staff') renderStaffView();
    else if (state.view === 'coverage') renderCoverageView();
    else if (state.view === 'availability') renderAvailabilityView();
    else if (state.view === 'quality') renderQualityView();
    else if (state.view === 'audit') renderAuditView();
  }

  async function reload() {
    if (viewEl) viewEl.innerHTML = '<div class="crm-loading">جاري التحميل...</div>';
    try {
      state.data = await loadAll(supabase);
      try { state.patients = await loadPatients(supabase); } catch { state.patients = []; }
      try { state.pinned = (await loadSetting(supabase, 'pinned_governorates', DEFAULT_PINNED)) || DEFAULT_PINNED; } catch { state.pinned = DEFAULT_PINNED; }
      try { const rows = await loadLiveStatus(supabase); state.liveStatus = new Map(rows.map((r) => [r.user_id, r])); } catch { state.liveStatus = new Map(); }
      state.providers = buildProviders(state.data);
      state.groups = groupProviders(state.providers);
      try { state.audit = await loadAudit(supabase); } catch { state.audit = []; }
      try { state.platformContact = await loadPlatformContact(CRM_CONFIG.platformUrl); } catch { state.platformContact = null; }
      try { state.platformSettings = await loadPlatformSettings(supabase); } catch { state.platformSettings = {}; }
      try {
        const codes = await loadVisitTimes(supabase);
        const map = new Map();
        for (const row of codes) {
          const entry = map.get(row.booking_id) || {};
          if (row.code_type === 'start') entry.start = row.used_at;
          else if (row.code_type === 'end') entry.end = row.used_at;
          map.set(row.booking_id, entry);
        }
        state.visitTimes = map;
      } catch { state.visitTimes = new Map(); }
      if (isAdmin) {
        try { state.staff = await loadStaff(supabase); state.staffError = ''; } catch (err) { state.staff = []; state.staffError = err.message || String(err); }
      }

      const hashKey = readHash();
      state.selectedKey = state.groups.some((g) => g.key === hashKey)
        ? hashKey
        : (state.groups.some((g) => g.key === state.selectedKey) ? state.selectedKey : state.groups[0]?.key || null);
      if (state.selectedKey && state.view === 'providers') setHashKey(state.selectedKey);

      const assignedCount = state.groups.filter((g) => g.key !== UNASSIGNED_KEY).length;
      if (subEl) subEl.textContent = `${formatNumber(assignedCount)} محافظة فيها مقدمي خدمة · ${formatNumber(state.providers.length)} مقدم خدمة إجمالاً`;
      if (updatedEl) updatedEl.textContent = `آخر تحديث ${new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}`;
      renderPinned();
      render();
    } catch (err) {
      if (viewEl) viewEl.innerHTML = `<div class="crm-empty text-danger">تعذر تحميل البيانات: ${escapeHtml(err.message || String(err))}</div>`;
      showToast(`تعذر تحميل البيانات: ${err.message || err}`, 'error');
    }
  }

  /* ------------------------------ wiring ------------------------------ */

  let timer = null;
  searchEl?.addEventListener('input', () => {
    state.query = searchEl.value || '';
    if (searchClear) searchClear.hidden = !state.query.trim();
    clearTimeout(timer);
    timer = setTimeout(() => { if (state.view === 'providers') render(); }, 160);
  });
  searchClear?.addEventListener('click', () => {
    if (searchEl) searchEl.value = '';
    state.query = '';
    if (searchClear) searchClear.hidden = true;
    if (state.view === 'providers') render();
  });

  navEl?.querySelectorAll('[data-view]').forEach((item) => item.addEventListener('click', (event) => {
    event.preventDefault();
    setView(item.dataset.view);
  }));

  document.addEventListener('click', (event) => {
    const openBtn = event.target.closest('[data-open]');
    if (openBtn) { openPerson(openBtn.dataset.open); return; }
    const patientBtn = event.target.closest('[data-open-patient]');
    if (patientBtn) {
      const patient = state.patients.find((p) => p.id === patientBtn.dataset.openPatient);
      if (patient) openPatient(patient);
      return;
    }
    const docBtn = event.target.closest('[data-doc-path]');
    if (docBtn) {
      openDocumentViewer({ path: docBtn.dataset.docPath, label: docBtn.dataset.docLabel, meta: docBtn.dataset.docMeta });
      return;
    }
    const storageOpen = event.target.closest('[data-storage-open]');
    if (storageOpen) { loadStorage(storageOpen.dataset.storageOpen || ''); return; }
    const storageUp = event.target.closest('[data-storage-up]');
    if (storageUp) { loadStorage(storageUp.dataset.storageUp || ''); return; }
  });

  document.getElementById('btn-refresh')?.addEventListener('click', reload);
  document.getElementById('filter-form')?.addEventListener('input', (event) => {
    const el = event.target;
    if (!el.name) return;
    if (el.name === 'activeOnly') state.filters.activeOnly = el.checked;
    else state.filters[el.name] = el.value;
    if (state.view === 'providers') render();
  });
  document.getElementById('filter-reset')?.addEventListener('click', () => {
    state.filters = { status: '', city: '', priceMin: '', priceMax: '', expMin: '', activeOnly: false };
    document.getElementById('filter-form')?.reset();
    if (state.view === 'providers') render();
  });
  document.getElementById('export-all')?.addEventListener('click', () => exportProviders(state.providers, 'all'));

  await reload();
  const firstAllowed = VIEWS.find((v) => canView(v.key))?.key || 'providers';
  setView(canView('providers') ? 'providers' : firstAllowed);
}
