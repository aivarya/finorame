const nav = document.getElementById('nav');
window.addEventListener('scroll', () => {
  nav.classList.toggle('scrolled', window.scrollY > 12);
}, { passive: true });

// Hero scroll-scrub: the video drifts and slowly zooms while the copy/card
// recede and fade, so scrolling reads as leaving the scene rather than a
// static video just looping behind static text.
const heroEl = document.querySelector('.hero');
const heroVideoWrap = document.querySelector('.hero-video-wrap');
const heroInner = document.querySelector('.hero-inner');

if (heroEl && heroVideoWrap && heroInner) {
  let ticking = false;

  const updateHeroScroll = () => {
    const heroHeight = heroEl.offsetHeight;
    const progress = Math.min(Math.max(window.scrollY / heroHeight, 0), 1);

    heroVideoWrap.style.transform = `translateY(${progress * heroHeight * 0.22}px) scale(${1 + progress * 0.06})`;
    heroInner.style.transform = `translateY(${progress * 50}px)`;
    heroInner.style.opacity = `${1 - progress * 1.15}`;

    ticking = false;
  };

  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(updateHeroScroll);
      ticking = true;
    }
  }, { passive: true });

  updateHeroScroll();
}

const navToggle = document.getElementById('navToggle');
const navLinksWrap = document.getElementById('navLinks');
navToggle?.addEventListener('click', () => {
  navLinksWrap.classList.toggle('open');
});
navLinksWrap?.querySelectorAll('a').forEach((a) => {
  a.addEventListener('click', () => navLinksWrap.classList.remove('open'));
});

const sections = document.querySelectorAll('section[id], header[id]');
const navAnchors = document.querySelectorAll('.nav-links a');
const spyObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      navAnchors.forEach((a) => a.classList.remove('active'));
      const match = document.querySelector(`.nav-links a[href="#${entry.target.id}"]`);
      match?.classList.add('active');
    }
  });
}, { rootMargin: '-45% 0px -45% 0px' });
sections.forEach((s) => spyObserver.observe(s));

const revealObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add('is-visible');
      revealObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.15 });
document.querySelectorAll('.reveal').forEach((el) => revealObserver.observe(el));

/* ------------------------------------------------------------------
   Consultation modal
   Mirrors the live jyorah.com flow: a submission fires three requests
   in parallel — Airtable (row storage), EmailJS (notification email to
   the team), and n8n (customer auto-reply webhook). The Airtable write
   and the n8n webhook both go through server-side proxies (/api/airtable,
   /api/n8n) so no credential is exposed to the browser; EmailJS's public
   key is safe client-side by design.
------------------------------------------------------------------- */
function openModal(service, message) {
  const modal = document.getElementById('consultModal');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';

  document.getElementById('consultForm').style.display = '';
  document.getElementById('consultSuccess').style.display = 'none';

  const btn = document.getElementById('cf-submit');
  btn.disabled = false;
  document.getElementById('cf-btn-text').style.display = 'inline';
  document.getElementById('cf-btn-loading').style.display = 'none';

  const serviceSelect = document.getElementById('cf-service');
  if (service) {
    for (let i = 0; i < serviceSelect.options.length; i++) {
      if (serviceSelect.options[i].value === service) {
        serviceSelect.selectedIndex = i;
        break;
      }
    }
  } else {
    serviceSelect.selectedIndex = 0;
  }

  const msgField = document.getElementById('cf-msg');
  msgField.value = message || '';
}

function closeModal() {
  document.getElementById('consultModal').classList.remove('open');
  document.body.style.overflow = '';
}

document.getElementById('consultModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'consultModal') closeModal();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

async function submitConsult(e) {
  e.preventDefault();
  const btn = document.getElementById('cf-submit');
  const btnText = document.getElementById('cf-btn-text');
  const btnLoading = document.getElementById('cf-btn-loading');
  btn.disabled = true;
  btnText.style.display = 'none';
  btnLoading.style.display = 'inline';

  const fd = new FormData(e.target);
  const payload = Object.fromEntries(fd.entries());
  const cfg = window._JYORAH || {};

  if (!cfg.emailjsPublicKey) console.warn('[Jyorah] No EmailJS key — is the dev server running?');

  const mobile = payload.countryCode + ' ' + payload.phone;

  const airtablePromise = fetch('/api/airtable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: payload.fullName,
      email: payload.email,
      mobile,
      service: payload.service,
      message: payload.message || ''
    })
  });

  const emailjsPromise = (window.emailjs && cfg.emailjsServiceId)
    ? window.emailjs.send(cfg.emailjsServiceId, cfg.emailjsTemplateId, {
        fullName: payload.fullName,
        email: payload.email,
        mobile: mobile,
        service: payload.service,
        message: payload.message || ''
      }, { publicKey: cfg.emailjsPublicKey })
    : Promise.resolve();

  const n8nPromise = fetch('/api/n8n', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: payload.fullName,
      email: payload.email,
      mobile: mobile,
      service: payload.service,
      description: payload.message || ''
    })
  });

  const [airtableResult, emailjsResult, n8nResult] = await Promise.allSettled([
    airtablePromise,
    emailjsPromise,
    n8nPromise
  ]);

  if (airtableResult.status === 'rejected') console.error('[Jyorah] Airtable error:', airtableResult.reason);
  if (emailjsResult.status === 'rejected') console.error('[Jyorah] EmailJS error:', emailjsResult.reason);
  if (n8nResult.status === 'fulfilled') console.log('[Jyorah] N8N webhook sent successfully');
  if (n8nResult.status === 'rejected') console.warn('[Jyorah] N8N webhook failed (non-critical):', n8nResult.reason);

  document.getElementById('consultForm').style.display = 'none';
  document.getElementById('consultSuccess').style.display = 'block';
  btn.disabled = false;
  btnText.style.display = 'inline';
  btnLoading.style.display = 'none';
}
