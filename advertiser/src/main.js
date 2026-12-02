import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import './style.css';

const API_BASE = 'https://adsplus-api-staging.onrender.com';
const firebaseApp = initializeApp({
  apiKey: 'AIzaSyBF64dO3FmiJEp7wO4vUQmHVBNUNcOULGc',
  authDomain: 'adsplus-user-app.firebaseapp.com',
  projectId: 'adsplus-user-app',
  storageBucket: 'adsplus-user-app.firebasestorage.app',
  messagingSenderId: '918151839730',
  appId: '1:918151839730:web:2e808bfa5457155067f56b',
  measurementId: 'G-BD32ZX2368'
});
const auth = getAuth(firebaseApp);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

const root = document.querySelector('#app');
const money = (value) => {
  try {
    const paise = BigInt(value || 0);
    const whole = paise / 100n;
    const fraction = String(paise % 100n).padStart(2, '0');
    return '₹' + whole.toLocaleString('en-IN') + '.' + fraction;
  } catch { return '₹0.00'; }
};
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));
const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', {
  day: '2-digit', month: 'short', year: 'numeric'
}) : '—';
const rupeesToPaise = value => {
  const raw = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error('Enter rupees with up to 2 decimal places.');
  const [whole, fraction = ''] = raw.split('.');
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))).toString();
};
const localDateTime = date => {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};
const startDefault = () => localDateTime(new Date(Date.now() + 5 * 60000));
const endDefault = () => localDateTime(new Date(Date.now() + 7 * 86400000));
let currentUser = null;
let advertiser = null;
let campaigns = [];
let ads = [];
let metrics = null;
let busy = false;

async function api(path, options = {}) {
  if (!currentUser) throw new Error('Please sign in with Google.');
  const token = await currentUser.getIdToken();
  const response = await fetch(API_BASE + path, {
    method: options.method || 'GET',
    headers: {
      'Authorization': 'Bearer ' + token,
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store'
  });
  const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) {
    const messages = {
      advertiser_account_not_provisioned: 'This Google email is not yet linked to an advertiser account. Ask an Ads+ administrator to create your advertiser profile.',
      advertiser_account_ambiguous: 'More than one advertiser profile uses this email. Contact Ads+ support.',
      email_unverified: 'Verify your Google email and sign in again.',
      no_token: 'Your session expired. Sign in again.'
    };
    throw new Error(messages[data.error] || data.error || ('Request failed (' + response.status + ')'));
  }
  return data;
}

function showToast(message, isError = false) {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.append(toast);
  }
  toast.classList.toggle('error', isError);
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove('visible'), 3600);
}

function statusPill(status) {
  const value = String(status || 'unknown');
  const safe = ['draft', 'active', 'paused', 'ended'].includes(value) ? value : 'unknown';
  return '<span class="status ' + safe + '">' + esc(value) + '</span>';
}

function renderSignIn() {
  root.innerHTML = `
    <main class="auth-shell">
      <div class="auth-card">
        <a class="brand" href="https://adsplusprof.me/" aria-label="Ads+ home"><span class="brand-mark">A<span>+</span></span><span>Ads<span class="brand-plus">+</span></span></a>
        <span class="eyebrow">ADVERTISER STUDIO</span>
        <h1>Put your brand<br>in the conversation.</h1>
        <p class="muted">Sign in with the verified Google email registered to your Ads+ advertiser account.</p>
        <button class="button primary wide" id="google-signin"><span class="google-g">G</span> Continue with Google</button>
        <div class="auth-foot"><span>Secure Google sign-in</span><span>Sponsored link ads only</span></div>
      </div>
    </main>`;
  document.querySelector('#google-signin').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Opening Google…';
    try { await signInWithPopup(auth, provider); }
    catch (error) {
      showToast(error.code === 'auth/unauthorized-domain'
        ? 'Add this portal domain to Firebase Authentication authorized domains.'
        : error.message || 'Google sign-in failed.', true);
      button.disabled = false;
      button.innerHTML = '<span class="google-g">G</span> Continue with Google';
    }
  });
}

function renderNoAccess(email) {
  root.innerHTML = `
    <main class="auth-shell">
      <div class="auth-card">
        <a class="brand" href="https://adsplusprof.me/"><span class="brand-mark">A<span>+</span></span><span>Ads<span class="brand-plus">+</span></span></a>
        <span class="eyebrow">ACCOUNT SETUP REQUIRED</span>
        <h1>One more step.</h1>
        <p class="muted">You're signed in as <strong>${esc(email)}</strong>, but this email is not yet provisioned as an Ads+ advertiser.</p>
        <div class="notice">Ask an Ads+ administrator to add this verified email in the Advertisers section. Then sign in here again.</div>
        <button class="button ghost wide" id="signout">Sign out</button>
      </div>
    </main>`;
  document.querySelector('#signout').addEventListener('click', () => signOut(auth));
}

function renderLoading(message = 'Loading your advertiser workspace…') {
  root.innerHTML = `<main class="auth-shell"><div class="auth-card"><span class="brand-mark">A<span>+</span></span><h2>Ads+ Advertiser Studio</h2><p class="muted">${esc(message)}</p><div class="loader"></div></div></main>`;
}

function renderDashboard() {
  const rows = campaigns.length ? campaigns.map(campaign => `
    <tr>
      <td><strong>${esc(campaign.name)}</strong><small>${esc(campaign.pricing_model.toUpperCase())} · ${money(BigInt(campaign.rate_paise || 0) * 100n)}</small></td>
      <td>${statusPill(campaign.status)}</td>
      <td>${money(campaign.budget_paise)}</td>
      <td>${money(campaign.spent_paise)}</td>
      <td>${esc(campaign.ads_count || '0')}</td>
      <td><span class="date-range">${dateLabel(campaign.starts_at)} – ${dateLabel(campaign.ends_at)}</span></td>
      <td>${['draft','paused'].includes(campaign.status) ? '<button class="table-action" data-add-ad="' + esc(campaign.id) + '">Add link ad</button>' : '<span class="muted">Admin-managed</span>'}</td>
    </tr>`).join('') : '<tr><td colspan="7" class="empty">No campaign requests yet. Create your first draft.</td></tr>';

  const adRows = ads.length ? ads.map(ad => `
    <tr><td><strong>${esc(ad.title)}</strong><small>${esc(ad.body)}</small></td>
      <td>${esc(ad.campaign_name)}</td><td>${statusPill(ad.status)}</td>
      <td><a href="${esc(ad.target_url)}" target="_blank" rel="noopener noreferrer">Preview ↗</a></td></tr>`).join('') :
    '<tr><td colspan="4" class="empty">Your submitted link ads will appear here.</td></tr>';

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <a class="brand" href="https://adsplusprof.me/"><span class="brand-mark">A<span>+</span></span><span>Ads<span class="brand-plus">+</span></span></a>
        <div class="side-caption">ADVERTISER WORKSPACE</div>
        <div class="account-box"><span class="avatar">${esc((advertiser.name || 'A').slice(0,1).toUpperCase())}</span><div><strong>${esc(advertiser.name)}</strong><small>${esc(advertiser.contact_email)}</small></div></div>
        <div class="sidebar-note"><strong>Review-first delivery</strong><p>New campaigns and ads stay inactive until Ads+ admin approval and budget confirmation.</p></div>
        <a class="sidebar-link" href="https://adsplusprof.me/">← Back to Ads+</a>
      </aside>
      <main class="main">
        <header class="topbar">
          <div><span class="eyebrow">OVERVIEW</span><h1>Advertiser Studio</h1><p class="muted">Create and track your sponsored-link campaign requests.</p></div>
          <div class="top-actions"><span class="signed-as">${esc(currentUser.email || '')}</span><button class="icon-button" id="refresh" title="Refresh" aria-label="Refresh">↻</button><button class="button ghost small" id="signout">Sign out</button></div>
        </header>
        <section class="metrics-grid">
          <article class="metric-card"><span>Total campaigns</span><strong>${esc(metrics?.campaigns_total || '0')}</strong><small>All campaign requests</small></article>
          <article class="metric-card"><span>Draft review</span><strong>${esc(metrics?.campaigns_draft || '0')}</strong><small>Waiting for Ads+ approval</small></article>
          <article class="metric-card"><span>Active campaigns</span><strong>${esc(metrics?.campaigns_active || '0')}</strong><small>Approved by Ads+ admin</small></article>
          <article class="metric-card"><span>Proposed budget</span><strong>${money(metrics?.budget_total_paise)}</strong><small>Not a payment or charge</small></article>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">CAMPAIGNS</span><h2>Your campaign requests</h2><p class="muted">Only campaigns belonging to your advertiser profile are shown.</p></div><button id="new-campaign" class="button primary">＋ New campaign</button></div>
          <div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Status</th><th>Budget</th><th>Spent</th><th>Ads</th><th>Schedule</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">CREATIVES</span><h2>Your link ads</h2><p class="muted">A click-through link is the only supported ad format in this release.</p></div></div>
          <div class="table-wrap"><table><thead><tr><th>Ad</th><th>Campaign</th><th>Status</th><th>Destination</th></tr></thead><tbody>${adRows}</tbody></table></div>
        </section>
        <footer class="footer-note">Ads+ never activates a campaign from this portal. Budget funding, compliance review and launch approval remain with Ads+ administration.</footer>
      </main>
    </div>`;

  document.querySelector('#new-campaign').addEventListener('click', openCampaignDialog);
  document.querySelector('#refresh').addEventListener('click', () => loadDashboard(true));
  document.querySelector('#signout').addEventListener('click', () => signOut(auth));
  document.querySelectorAll('[data-add-ad]').forEach(button => button.addEventListener('click', () => openAdDialog(button.dataset.addAd)));
}

async function loadDashboard(showLoading = false) {
  if (showLoading) renderLoading('Refreshing your campaigns…');
  try {
    const profile = await api('/v1/advertiser/me');
    advertiser = profile.advertiser;
    const [dashboard, campaignResponse, adResponse] = await Promise.all([
      api('/v1/advertiser/dashboard'),
      api('/v1/advertiser/campaigns?limit=100&offset=0'),
      api('/v1/advertiser/ads?limit=100&offset=0')
    ]);
    metrics = dashboard.metrics;
    campaigns = campaignResponse.items || [];
    ads = adResponse.items || [];
    renderDashboard();
  } catch (error) {
    if (/advertiser_account_not_provisioned|advertiser_account_ambiguous/.test(error.message)) {
      renderNoAccess(currentUser.email);
    } else {
      root.innerHTML = `<main class="auth-shell"><div class="auth-card"><span class="eyebrow">WORKSPACE UNAVAILABLE</span><h1>We couldn't load your campaigns.</h1><p class="muted">${esc(error.message)}</p><button class="button primary wide" id="retry">Try again</button><button class="button ghost wide" id="signout">Sign out</button></div></main>`;
      document.querySelector('#retry').addEventListener('click', () => loadDashboard(true));
      document.querySelector('#signout').addEventListener('click', () => signOut(auth));
    }
  }
}

function openCampaignDialog() {
  const dialog = document.querySelector('#campaign-dialog');
  const form = document.querySelector('#campaign-form');
  form.reset();
  form.elements.starts_at.value = startDefault();
  form.elements.ends_at.value = endDefault();
  document.querySelector('#campaign-status').textContent = '';
  dialog.showModal();
}
function openAdDialog(campaignId) {
  const form = document.querySelector('#ad-form');
  form.reset();
  form.elements.campaign_id.value = campaignId;
  form.elements.cta_text.value = 'Learn more';
  document.querySelector('#ad-status').textContent = '';
  document.querySelector('#ad-dialog').showModal();
}
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
  document.querySelector('#' + button.dataset.close).close();
}));

document.querySelector('#campaign-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  const status = document.querySelector('#campaign-status');
  const submit = form.querySelector('[type="submit"]');
  busy = true; submit.disabled = true; status.textContent = 'Submitting draft…';
  try {
    const data = new FormData(form);
    await api('/v1/advertiser/campaigns', {
      method: 'POST',
      body: {
        name: data.get('name'),
        pricing_model: data.get('pricing_model'),
        rate_paise: rupeesToPaise(data.get('rate')),
        budget_paise: rupeesToPaise(data.get('budget')),
        daily_cap_per_device: Number(data.get('daily_cap_per_device')),
        starts_at: new Date(data.get('starts_at')).toISOString(),
        ends_at: new Date(data.get('ends_at')).toISOString()
      }
    });
    document.querySelector('#campaign-dialog').close();
    showToast('Campaign draft submitted for admin review.');
    await loadDashboard(true);
  } catch (error) { status.textContent = error.message; }
  finally { busy = false; submit.disabled = false; }
});

document.querySelector('#ad-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  const status = document.querySelector('#ad-status');
  const submit = form.querySelector('[type="submit"]');
  busy = true; submit.disabled = true; status.textContent = 'Submitting link ad…';
  try {
    const data = new FormData(form);
    await api('/v1/advertiser/ads', {
      method: 'POST',
      body: {
        campaign_id: data.get('campaign_id'),
        title: data.get('title'),
        body: data.get('body'),
        cta_text: data.get('cta_text'),
        target_url: data.get('target_url')
      }
    });
    document.querySelector('#ad-dialog').close();
    showToast('Link ad submitted in paused status for admin review.');
    await loadDashboard(true);
  } catch (error) { status.textContent = error.message; }
  finally { busy = false; submit.disabled = false; }
});

onAuthStateChanged(auth, user => {
  currentUser = user;
  if (!user) renderSignIn();
  else { renderLoading(); loadDashboard(); }
});
