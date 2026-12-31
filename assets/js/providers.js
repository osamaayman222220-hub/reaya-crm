/**
 * CRM رعاية - دليل مقدمي الخدمة، كل محافظة لوحدها.
 *
 * بيقرأ السجلات الحقيقية من قاعدة البيانات:
 *   profiles                                  -> الاسم، الهاتف، المحافظة، المدينة، الدور
 *   nurse_profiles / physiotherapist_profiles -> التحقق، العقد، السعر، الخبرة، الجنس (لو متسجل)
 *   nurse_documents / physiotherapist_documents -> المستندات وحالة مراجعتها
 *
 * لستة المحافظات بتتبني من البيانات نفسها، مش من لستة ثابتة.
 * جوه كل محافظة: الممرضين / الممرضات / العلاج الطبيعي، كل قسم لوحده.
 */

import { getSupabaseClient, withTimeout } from './supabase.js';
import { escapeHtml, formatEGP, formatDate, formatNumber, phoneInfo, showToast } from './app.js';
import {
  ROLE_LABELS,
  VERIFICATION_STATUS,
  CONTRACT_STATUS,
  DOCUMENT_LABELS,
  DOC_REVIEW_LABELS,
} from './config.js';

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

/** الـ27 محافظة، بتستخدم بس لطبع اسم مرتب للقيمة اللي جاية من البيانات. */
const CANONICAL_GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'الدقهلية', 'الشرقية', 'الغربية', 'المنوفية', 'القليوبية',
  'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء',
  'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر',
  'الوادي الجديد', 'مطروح',
];

function govKey(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  s = s
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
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
    const id = row[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

function documentSummary(rows) {
  const list = (rows || []).map((doc) => ({
    type: doc.document_type,
    label: DOCUMENT_LABELS[doc.document_type] || doc.document_type,
    status: doc.review_status || 'pending',
  }));
  return {
    list,
    total: list.length,
    approved: list.filter((d) => d.status === 'approved').length,
    pending: list.filter((d) => d.status === 'pending').length,
    rejected: list.filter((d) => d.status === 'rejected').length,
  };
}

function buildProviders({ profiles, nurses, physios, nurseDocs, physioDocs }) {
  const nurseByUser = new Map((nurses || []).map((row) => [row.user_id, row]));
  const physioByUser = new Map((physios || []).map((row) => [row.user_id, row]));
  const nurseDocsById = groupBy(nurseDocs, 'nurse_id');
  const physioDocsById = groupBy(physioDocs, 'physio_id');

  return (profiles || []).map((profile) => {
    const isPhysio = profile.role === 'physiotherapist';
    const providerRow = isPhysio ? physioByUser.get(profile.id) : nurseByUser.get(profile.id);
    const docs = isPhysio
      ? documentSummary(physioDocsById.get(providerRow?.id))
      : documentSummary(nurseDocsById.get(providerRow?.id));

    const governorate = firstNonEmpty(profile.governorate, providerRow?.governorate);
    const city = firstNonEmpty(profile.city, providerRow?.city);
    const statusKey = providerRow
      ? (VERIFICATION_STATUS[providerRow.verification_status] ? providerRow.verification_status : 'none')
      : 'no_profile';

    const rawGender = String(providerRow?.gender || '').toLowerCase();
    const gender = rawGender === 'male' || rawGender === 'female' ? rawGender : null;

    return {
      id: profile.id,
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
      contractKey: providerRow?.contract_status || '',
      contractLabel: CONTRACT_STATUS[providerRow?.contract_status] || '—',
      price: isPhysio ? (providerRow?.session_price ?? null) : (providerRow?.visit_price ?? null),
      specialization: providerRow?.specialization || '',
      experienceYears: providerRow?.experience_years,
      licenseNumber: providerRow?.license_number || '',
      qualifications: providerRow?.qualifications || '',
      rejectionReason: providerRow?.rejection_reason || '',
      archived: Boolean(providerRow?.archived_at),
      verifiedFlag: providerRow?.verified === true,
      providerActive: providerRow?.is_active,
      accountActive: profile.is_active !== false && !profile.suspended_at,
      hasProfile: Boolean(providerRow),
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
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: provider.govKey ? govDisplayName(provider.governorate) : 'بدون محافظة',
        providers: [],
      });
    }
    groups.get(key).providers.push(provider);
  }

  const list = [...groups.values()];
  for (const group of list) {
    group.providers.sort((a, b) => {
      const byStatus = (STATUS_ORDER[a.statusKey] ?? 9) - (STATUS_ORDER[b.statusKey] ?? 9);
      if (byStatus !== 0) return byStatus;
      return a.name.localeCompare(b.name, 'ar');
    });
    group.counts = countSections(group.providers);
    group.counts.approved = group.providers.filter((p) => p.statusKey === 'approved').length;
    group.counts.pending = group.providers.filter((p) => p.statusKey === 'pending').length;
    group.counts.rejected = group.providers.filter((p) => p.statusKey === 'rejected').length;
    group.counts.suspended = group.providers.filter((p) => p.statusKey === 'suspended').length;
    group.counts.pendingDocs = group.providers.reduce((sum, p) => sum + p.docs.pending, 0);
    group.counts.cities = new Set(group.providers.map((p) => p.city).filter(Boolean)).size;
  }

  const assigned = list.filter((g) => g.key !== UNASSIGNED_KEY).sort((a, b) => {
    if (b.counts.all !== a.counts.all) return b.counts.all - a.counts.all;
    return a.name.localeCompare(b.name, 'ar');
  });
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
  return `<span class="role-badge ${provider.role}">${escapeHtml(meta.short)}</span>${
    gender ? ` <span class="gender-badge ${gender.cls}">${escapeHtml(gender.ar)}</span>` : ''
  }`;
}

function docPills(docs) {
  if (!docs.total) return '<span class="doc-pill no">مفيش مستندات مرفوعة</span>';
  return docs.list
    .map((doc) => {
      const meta = DOC_REVIEW_LABELS[doc.status] || { ar: doc.status, cls: '' };
      return `<span class="doc-pill ${meta.cls}" title="${escapeHtml(doc.label)} — ${escapeHtml(meta.ar)}">${escapeHtml(doc.label)} · ${escapeHtml(meta.ar)}</span>`;
    })
    .join('');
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

  if (provider.specialization) {
    lines.push(`<div class="provider-line"><span class="k">التخصص</span><span class="v">${escapeHtml(provider.specialization)}</span></div>`);
  }
  lines.push(`<div class="provider-line"><span class="k">${priceLabel}</span><span class="v">${escapeHtml(formatEGP(provider.price))}</span></div>`);
  if (provider.experienceYears !== null && provider.experienceYears !== undefined) {
    lines.push(`<div class="provider-line"><span class="k">سنوات الخبرة</span><span class="v">${formatNumber(provider.experienceYears)}</span></div>`);
  }
  lines.push(`<div class="provider-line"><span class="k">الهاتف</span><span class="v">${
    phone.shown
      ? `<a href="tel:${escapeHtml(phone.tel)}" dir="ltr">${escapeHtml(phone.shown)}</a>`
      : '<span class="text-muted">—</span>'
  }</span></div>`);
  lines.push(`<div class="provider-line"><span class="k">العقد</span><span class="v">${escapeHtml(provider.contractLabel)}</span></div>`);

  return `
    <article class="provider-card role-${provider.role}">
      <div class="provider-top">
        <div>
          <div class="provider-name">${escapeHtml(provider.name)}</div>
          <div class="text-muted" style="font-size:12px">
            ${escapeHtml(provider.city || 'مدينة غير محددة')} · انضم ${escapeHtml(formatDate(provider.joinedAt))}
          </div>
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
        <span class="text-muted" style="font-size:11.5px">
          المستندات: ${formatNumber(provider.docs.total)}
          (${formatNumber(provider.docs.approved)} معتمد · ${formatNumber(provider.docs.pending)} قيد المراجعة)
        </span>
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

  if (noGender.length) {
    warnings.push(`${formatNumber(noGender.length)} ممرض من غير جنس مسجل في قاعدة البيانات، فمش ممكن يتقسموا ممرضين/ممرضات (${noGender.slice(0, 6).map((p) => p.name).join('، ')}${noGender.length > 6 ? '…' : ''}).`);
  }
  if (noProfile.length) {
    warnings.push(`${formatNumber(noProfile.length)} حساب بدور مقدم خدمة لكن من غير ملف مقدم خدمة (${noProfile.map((p) => p.name).join('، ')}).`);
  }
  if (noPhone.length) {
    warnings.push(`${formatNumber(noPhone.length)} حساب من غير رقم هاتف (${noPhone.map((p) => p.name).join('، ')}).`);
  }
  if (approvedInactive.length) {
    warnings.push(`${formatNumber(approvedInactive.length)} مقدم معتمد لكن حسابه مش مفعّل (is_active = false).`);
  }
  if (noDocs.length) {
    warnings.push(`${formatNumber(noDocs.length)} مقدم من غير أي مستند مرفوع.`);
  }
  if (approvedNoDocs.length) {
    warnings.push(`${formatNumber(approvedNoDocs.length)} مقدم حالته «معتمد» من غير أي مستند معتمد.`);
  }
  return warnings;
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

/** بيقرأ الجدول، ولو عمود gender لسه مش موجود بيرجع يقرأ من غيره. */
async function selectWithGender(supabase, table, columns) {
  const first = await supabase.from(table).select(columns);
  if (!first.error) return first;
  const message = String(first.error.message || '');
  if (!/gender/i.test(message)) return first;
  const fallback = columns.split(',').map((c) => c.trim()).filter((c) => c !== 'gender').join(', ');
  return supabase.from(table).select(fallback);
}

export async function mountProvidersPage(ctx) {
  if (ctx.blocked) return;

  const supabase = getSupabaseClient();
  const state = { providers: [], groups: [], selectedKey: null, section: 'all', query: '', genderAvailable: false };

  const chipsEl = document.getElementById('gov-chips');
  const viewEl = document.getElementById('gov-view');
  const subEl = document.getElementById('gov-picker-sub');
  const searchEl = document.getElementById('provider-search');
  const searchClear = document.getElementById('search-clear');
  const searchMeta = document.getElementById('search-meta');
  const updatedEl = document.getElementById('last-updated');

  function readHashKey() {
    const match = /gov=([^&]+)/.exec(window.location.hash || '');
    return match ? decodeURIComponent(match[1]) : null;
  }

  function setHashKey(key) {
    const hash = `#gov=${encodeURIComponent(key)}`;
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  }

  function matchesQuery(provider, query) {
    if (!query) return true;
    return [provider.name, provider.phone, provider.city, provider.specialization, provider.governorate]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  }

  function renderChips() {
    if (!chipsEl) return;
    if (!state.groups.length) {
      chipsEl.innerHTML = '<div class="crm-empty">مفيش مقدمي خدمة مسجلين على المنصة لسه.</div>';
      return;
    }
    chipsEl.innerHTML = state.groups
      .map((group) => `
        <button type="button" class="gov-chip ${state.selectedKey === group.key ? 'active' : ''} ${group.key === UNASSIGNED_KEY ? 'is-unassigned' : ''}"
          data-gov="${escapeHtml(group.key)}">
          <span>${escapeHtml(group.name)}</span>
          <span class="gov-count">${formatNumber(group.counts.all)}</span>
        </button>
      `)
      .join('');

    chipsEl.querySelectorAll('.gov-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.selectedKey = chip.dataset.gov;
        state.section = 'all';
        setHashKey(state.selectedKey);
        renderChips();
        renderGovernorate();
      });
    });
  }

  function visibleProviders(group) {
    return group.providers.filter((provider) => {
      if (state.section !== 'all' && sectionOf(provider) !== state.section) return false;
      return true;
    });
  }

  function renderSectionTabs(group) {
    const counts = group.counts;
    const tabs = SECTIONS.filter((section) => section.key !== 'unknown' || counts.unknown > 0);
    return `
      <div class="service-tabs" id="service-tabs">
        ${tabs.map((section) => `
          <button type="button" class="service-tab ${state.section === section.key ? 'active' : ''}" data-section="${section.key}">
            ${escapeHtml(section.label)} <span class="tab-count">${formatNumber(counts[section.key])}</span>
          </button>
        `).join('')}
      </div>`;
  }

  function renderGovernorate() {
    if (!viewEl) return;
    const group = state.groups.find((g) => g.key === state.selectedKey);
    if (!group) {
      viewEl.innerHTML = '<div class="crm-card"><div class="crm-empty">اختار محافظة من فوق عشان تشوف مقدمي الخدمة بتوعها.</div></div>';
      return;
    }

    const list = visibleProviders(group);
    const duplicates = duplicatePhones(group.providers);
    const warnings = governorateWarnings(group);
    const noGenderAtAll = group.counts.unknown > 0 && group.counts.male === 0 && group.counts.female === 0;
    const genderNotice = noGenderAtAll
      ? `<div class="crm-alert crm-alert-info" style="margin:0 0 14px">
           <strong>التقسيم ممرضين/ممرضات لسه فاضي:</strong>
           صفحة التسجيل بتسأل على الجنس، لكنه مش بيتخزن في قاعدة البيانات (اتأكدنا: ولا ممرض عنده جنس مسجل).
           عشان كده ${formatNumber(group.counts.unknown)} ممرض/ممرضة ظاهرين تحت «جنس غير مسجل»، والتبويبين التانيين صفر.
           أول ما الجنس يتسجل، كل واحد هيروح لقسمه لوحده من غير أي تعديل في الصفحة.
         </div>`
      : '';

    viewEl.innerHTML = `
      ${genderNotice}
      <div class="crm-card mb-16">
        <div class="gov-head">
          <div>
            <h3>${escapeHtml(group.name)}</h3>
            <div class="gov-head-meta">
              ${formatNumber(group.counts.all)} مقدم خدمة ·
              ${formatNumber(group.counts.male)} ممرضين ·
              ${formatNumber(group.counts.female)} ممرضات ·
              ${formatNumber(group.counts.physio)} علاج طبيعي
            </div>
          </div>
          ${renderSectionTabs(group)}
        </div>
        <div class="crm-grid gov-kpis">
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">إجمالي المقدمين</div>
            <div class="crm-kpi-value">${formatNumber(group.counts.all)}</div>
          </div>
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">معتمدون</div>
            <div class="crm-kpi-value text-success">${formatNumber(group.counts.approved)}</div>
          </div>
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">قيد المراجعة</div>
            <div class="crm-kpi-value text-warning">${formatNumber(group.counts.pending)}</div>
          </div>
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">مرفوض / موقوف</div>
            <div class="crm-kpi-value text-danger">${formatNumber(group.counts.rejected + group.counts.suspended)}</div>
          </div>
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">مستندات بانتظار المراجعة</div>
            <div class="crm-kpi-value">${formatNumber(group.counts.pendingDocs)}</div>
          </div>
          <div class="crm-card crm-kpi-card">
            <div class="crm-kpi-label">مدن مغطاة</div>
            <div class="crm-kpi-value">${formatNumber(group.counts.cities)}</div>
          </div>
        </div>
      </div>

      <div class="provider-grid" id="provider-grid">
        ${list.length
          ? list.map((provider) => renderProviderCard(provider, duplicates)).join('')
          : `<div class="crm-card"><div class="crm-empty">مفيش حد في القسم ده جوه ${escapeHtml(group.name)}.</div></div>`}
      </div>

      <div class="crm-card gov-warnings">
        <h3 class="crm-card-title">ملاحظات على بيانات ${escapeHtml(group.name)}</h3>
        ${warnings.length
          ? `<ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`
          : '<p class="text-muted" style="margin:0">مفيش ملاحظات على بيانات المحافظة دي.</p>'}
      </div>
    `;

    viewEl.querySelectorAll('.service-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.section = tab.dataset.section;
        renderGovernorate();
      });
    });
  }

  function renderSearchResults() {
    if (!viewEl) return;
    const query = state.query.trim().toLowerCase();
    const hits = state.providers.filter((provider) => matchesQuery(provider, query));
    const byGov = new Map();
    for (const provider of hits) {
      const key = provider.govKey || UNASSIGNED_KEY;
      if (!byGov.has(key)) byGov.set(key, { name: provider.govKey ? govDisplayName(provider.governorate) : 'بدون محافظة', providers: [] });
      byGov.get(key).providers.push(provider);
    }

    if (searchMeta) {
      searchMeta.textContent = query
        ? `${formatNumber(hits.length)} نتيجة في ${formatNumber(byGov.size)} محافظة`
        : '';
    }

    if (!query) {
      renderGovernorate();
      return;
    }

    const duplicates = duplicatePhones(state.providers);
    viewEl.innerHTML = hits.length
      ? [...byGov.values()].map((group) => `
          <div class="search-group">
            <div class="search-group-head">
              <h3>${escapeHtml(group.name)}</h3>
              <span class="crm-pill">${formatNumber(group.providers.length)}</span>
            </div>
            <div class="provider-grid">
              ${group.providers.map((provider) => renderProviderCard(provider, duplicates)).join('')}
            </div>
          </div>
        `).join('')
      : '<div class="crm-card"><div class="crm-empty">مفيش نتيجة بالبحث ده في أي محافظة.</div></div>';
  }

  function refreshView() {
    if (state.query.trim()) renderSearchResults();
    else renderGovernorate();
  }

  async function reload() {
    if (chipsEl) chipsEl.innerHTML = '<div class="crm-loading">جاري تحميل مقدمي الخدمة...</div>';
    if (viewEl) viewEl.innerHTML = '';

    try {
      const [profilesRes, nursesRes, physiosRes, nurseDocsRes, physioDocsRes] = await withTimeout(
        Promise.all([
          supabase.from('profiles')
            .select('id, full_name, phone, email, role, governorate, city, is_active, suspended_at, created_at')
            .in('role', ['nurse', 'physiotherapist'])
            .order('created_at', { ascending: true }),
          selectWithGender(supabase, 'nurse_profiles',
            'id, user_id, governorate, city, specialization, verification_status, verified, is_active, contract_status, visit_price, experience_years, license_number, qualifications, rejection_reason, archived_at, gender'),
          selectWithGender(supabase, 'physiotherapist_profiles',
            'id, user_id, governorate, city, specialization, verification_status, verified, is_active, accepting_bookings, contract_status, session_price, experience_years, license_number, qualifications, rejection_reason, archived_at, gender'),
          supabase.from('nurse_documents').select('nurse_id, document_type, review_status'),
          supabase.from('physiotherapist_documents').select('physio_id, document_type, review_status'),
        ]),
        20000
      );

      const firstError = [profilesRes, nursesRes, physiosRes, nurseDocsRes, physioDocsRes].find((res) => res.error);
      if (firstError) throw firstError.error;

      state.genderAvailable = (nursesRes.data || []).some((row) => row.gender);
      state.providers = buildProviders({
        profiles: profilesRes.data || [],
        nurses: nursesRes.data || [],
        physios: physiosRes.data || [],
        nurseDocs: nurseDocsRes.data || [],
        physioDocs: physioDocsRes.data || [],
      });
      state.groups = groupProviders(state.providers);

      const hashKey = readHashKey();
      const stillExists = state.groups.some((group) => group.key === hashKey);
      state.selectedKey = stillExists
        ? hashKey
        : (state.selectedKey && state.groups.some((g) => g.key === state.selectedKey) ? state.selectedKey : state.groups[0]?.key || null);

      if (state.selectedKey) setHashKey(state.selectedKey);

      const assignedCount = state.groups.filter((g) => g.key !== UNASSIGNED_KEY).length;
      if (subEl) {
        subEl.textContent = `${formatNumber(assignedCount)} محافظة فيها مقدمي خدمة · ${formatNumber(state.providers.length)} مقدم خدمة إجمالاً`;
      }
      if (updatedEl) {
        updatedEl.textContent = `آخر تحديث ${new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}`;
      }

      renderChips();
      refreshView();
    } catch (err) {
      if (chipsEl) chipsEl.innerHTML = `<div class="crm-empty text-danger">تعذر تحميل البيانات: ${escapeHtml(err.message || String(err))}</div>`;
      showToast(`تعذر تحميل البيانات: ${err.message || err}`, 'error');
    }
  }

  let searchTimer = null;
  searchEl?.addEventListener('input', () => {
    state.query = searchEl.value || '';
    if (searchClear) searchClear.hidden = !state.query.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshView, 180);
  });

  searchClear?.addEventListener('click', () => {
    if (searchEl) searchEl.value = '';
    state.query = '';
    if (searchClear) searchClear.hidden = true;
    if (searchMeta) searchMeta.textContent = '';
    refreshView();
  });

  document.getElementById('btn-refresh')?.addEventListener('click', reload);
  window.addEventListener('hashchange', () => {
    const key = readHashKey();
    if (key && state.groups.some((group) => group.key === key)) {
      state.selectedKey = key;
      renderChips();
      refreshView();
    }
  });

  await reload();
}
