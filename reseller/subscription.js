(() => {
  'use strict';

  // ==========================================================================
  // Constants & Configuration
  // ==========================================================================
  const MONTHS_COUNT = 12;
  const DAYS_PER_MONTH = 30;
  const MS_PER_SECOND = 1000;
  const MS_PER_MINUTE = 60 * MS_PER_SECOND;
  const MS_PER_HOUR = 60 * MS_PER_MINUTE;
  const MS_PER_DAY = 24 * MS_PER_HOUR;
  const VERIFICATION_COOLDOWN_SECONDS = 60;
  const FOOTER_URL = 'https://seraproduct.com/footer';

  const CORE_BENEFITS = [
    'কাস্টমারের পণ্য অর্ডার করার সুবিধা।',
    'সবকিছু ম্যানেজ করার সুবিধা।',
    'সম্পূর্ণ রিসেলার ড্যাশবোর্ড ব্যবহারের সুবিধা।',
    'পণ্য ও অর্ডার ম্যানেজমেন্ট।',
    'লাইভ সাপোর্ট সুবিধা (WhatsApp)।',
    'প্রোফাইল ম্যানেজমেন্ট।',
    'ব্যবসার প্রয়োজনীয় রিসেলার ফিচার ব্যবহার।'
  ];

  // ==========================================================================
  // Application State (Scoped inside IIFE — no global pollution)
  // ==========================================================================
  const state = {
    auth: null,
    db: null,
    currentUser: null,
    resellerData: null,
    prices: null,
    countdownInterval: null,
    verificationCooldownInterval: null,
    selectedMonths: null,
    isPurchasing: false,
    authUnsubscribe: null
  };

  // ==========================================================================
  // Formatting & DOM Helpers (XSS-safe)
  // ==========================================================================
  function toBengaliDigits(value) {
    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    return String(value).replace(/\d/g, (d) => bnDigits[Number(d)]);
  }

  function padTwoBn(num) {
    return toBengaliDigits(String(Math.max(0, Math.floor(num))).padStart(2, '0'));
  }

  function formatTaka(amount) {
    const numeric = Number(amount);
    if (Number.isNaN(numeric)) return '৳0';
    const formatted = numeric.toLocaleString('en-US', {
      minimumFractionDigits: numeric % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
    return `৳${formatted}`;
  }

  function formatBengaliDate(timestampMs) {
    if (!timestampMs || Number.isNaN(Number(timestampMs))) return '-';
    try {
      return new Intl.DateTimeFormat('bn-BD', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(Number(timestampMs)));
    } catch (_) {
      return new Date(Number(timestampMs)).toLocaleString();
    }
  }

  // FIX: Firestore Timestamp / number / Date সবকিছু থেকে ms বের করা
  function timestampToMs(value) {
    if (value == null) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value === 'number') return value;
    if (value.seconds != null) return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000);
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function getEl(id) {
    return document.getElementById(id);
  }

  function showEl(id) {
    const el = getEl(id);
    if (el) el.classList.remove('hidden');
  }

  function hideEl(id) {
    const el = getEl(id);
    if (el) el.classList.add('hidden');
  }

  function openModal(modalId) {
    const modal = getEl(modalId);
    if (!modal) return;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    const closeBtn = modal.querySelector('.modal-close-btn');
    if (closeBtn) closeBtn.focus();
  }

  function closeModal(modalId) {
    const modal = getEl(modalId);
    if (!modal) return;
    modal.classList.add('hidden');
    const anyOpen = document.querySelector('.modal-backdrop:not(.hidden)');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function createSvgElement(pathMarkup, viewBox = '0 0 24 24', strokeWidth = '2') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', strokeWidth);
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = pathMarkup;
    return svg;
  }

  // ==========================================================================
  // Toast Notifications
  // ==========================================================================
  function showToast(message, type = 'info') {
    const container = getEl('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', 'status');
    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.setAttribute('aria-label', 'নোটিফিকেশন বন্ধ করুন');
    closeBtn.appendChild(createSvgElement('<line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />'));
    closeBtn.addEventListener('click', () => toast.remove());
    toast.appendChild(textSpan);
    toast.appendChild(closeBtn);
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 5500);
  }

  function showErrorToast(message) {
    showToast(message || 'একটি অপ্রত্যাশিত ত্রুটি ঘটেছে।', 'error');
  }

  function showSuccessToast(message) {
    showToast(message, 'success');
  }

  // ==========================================================================
  // Firebase Initialization (Uses existing project configuration)
  // ==========================================================================
  function ensureFirebaseInitialized() {
    if (typeof firebase === 'undefined') {
      throw new Error('Firebase SDK লোড হয়নি।');
    }
    if (!firebase.apps.length) {
      if (window.firebaseConfig && typeof window.firebaseConfig === 'object') {
        firebase.initializeApp(window.firebaseConfig);
      } else {
        throw new Error('বিদ্যমান Firebase Configuration পাওয়া যায়নি।');
      }
    }
    state.auth = firebase.auth();
    state.db = firebase.firestore();
  }

  // ==========================================================================
  // Skeleton Renderers
  // ==========================================================================
  function renderPricingSkeletons() {
    const skeletonGrid = getEl('pricing-skeleton-grid');
    if (!skeletonGrid) return;
    skeletonGrid.textContent = '';
    for (let i = 0; i < MONTHS_COUNT; i += 1) {
      const box = document.createElement('div');
      box.className = 'skeleton-box skeleton-pricing-card';
      skeletonGrid.appendChild(box);
    }
    showEl('pricing-skeleton-grid');
    hideEl('pricing-cards-grid');
    hideEl('pricing-error-state');
  }

  // ==========================================================================
  // Remote Footer Integration (Sandboxed Iframe + Graceful Fallback)
  // ==========================================================================
  async function loadFooter() {
    const skeleton = getEl('footer-skeleton');
    const container = getEl('footer-container');
    if (!container) return;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(FOOTER_URL, {
        method: 'GET',
        signal: controller.signal,
        credentials: 'omit'
      });
      clearTimeout(timeoutId);
      if (!response.ok) {
        throw new Error(`Footer HTTP ${response.status}`);
      }
      const rawHtml = await response.text();
      if (!rawHtml || !rawHtml.trim()) {
        throw new Error('Empty footer HTML');
      }
      const parser = new DOMParser();
      const parsedDoc = parser.parseFromString(rawHtml, 'text/html');
      parsedDoc.querySelectorAll('script').forEach((s) => s.remove());
      const sanitizedMarkup = `<!DOCTYPE html><html><head><base href="https://seraproduct.com/" target="_top" />${parsedDoc.head ? parsedDoc.head.innerHTML : ''}<style>body{margin:0;overflow-x:hidden;}</style></head><body>${parsedDoc.body ? parsedDoc.body.innerHTML : ''}</body></html>`;
      const iframe = document.createElement('iframe');
      iframe.className = 'remote-footer-iframe';
      iframe.title = 'Sera Product Footer';
      iframe.setAttribute('sandbox', 'allow-same-origin allow-top-navigation-by-user-activation');
      iframe.srcdoc = sanitizedMarkup;
      iframe.addEventListener('load', () => {
        try {
          const doc = iframe.contentDocument;
          if (doc && doc.body) {
            iframe.style.height = `${Math.max(120, doc.body.scrollHeight + 8)}px`;
          }
        } catch (_) {}
      });
      container.textContent = '';
      container.appendChild(iframe);
      if (skeleton) skeleton.classList.add('hidden');
      container.classList.remove('hidden');
    } catch (_) {
      clearTimeout(timeoutId);
      container.textContent = '';
      const fallback = document.createElement('footer');
      fallback.className = 'fallback-footer';
      const inner = document.createElement('div');
      inner.className = 'container';
      const p = document.createElement('p');
      p.textContent = `© ${toBengaliDigits(new Date().getFullYear())} `;
      const link = document.createElement('a');
      link.href = '/';
      link.textContent = 'Sera Product Reseller';
      const suffix = document.createTextNode(' — সর্বস্বত্ব সংরক্ষিত।');
      p.appendChild(link);
      p.appendChild(suffix);
      inner.appendChild(p);
      fallback.appendChild(inner);
      container.appendChild(fallback);
      if (skeleton) skeleton.classList.add('hidden');
      container.classList.remove('hidden');
    }
  }

  // ==========================================================================
  // Authentication State Management (onAuthStateChanged)
  // ==========================================================================
  function initAuthListener() {
    if (state.authUnsubscribe) {
      state.authUnsubscribe();
    }
    state.authUnsubscribe = state.auth.onAuthStateChanged(async (user) => {
      state.currentUser = user;
      await handleAuthStateChange(user);
    });
  }

  async function handleAuthStateChange(user) {
    if (!user) {
      state.resellerData = null;
      clearCountdown();
      hideEl('email-verification-section');
      hideEl('subscription-status-section');
      hideEl('header-balance-pill');
      hideEl('header-dashboard-btn');
      showEl('guest-notice-banner');
      showEl('header-login-btn');
      if (state.prices) renderSubscriptionCards();
      return;
    }
    hideEl('guest-notice-banner');
    hideEl('header-login-btn');
    showEl('header-dashboard-btn');
    if (!user.emailVerified) {
      showVerificationSection(user);
      hideEl('subscription-status-section');
      hideEl('header-balance-pill');
      if (state.prices) renderSubscriptionCards();
      return;
    }
    hideEl('email-verification-section');
    await checkResellerDocument(user);
    if (state.prices) renderSubscriptionCards();
  }

  // ==========================================================================
  // Email Verification System
  // ==========================================================================
  function showVerificationSection(user) {
    const emailEl = getEl('verification-email-address');
    if (emailEl) {
      emailEl.textContent = user.email || '';
    }
    showEl('email-verification-section');
    restoreVerificationCooldown(user.uid);
  }

  function getCooldownKey(uid) {
    return `sera_email_verify_until_${uid}`;
  }

  function restoreVerificationCooldown(uid) {
    if (!uid) return;
    const savedUntil = Number(sessionStorage.getItem(getCooldownKey(uid)) || 0);
    const remaining = Math.ceil((savedUntil - Date.now()) / 1000);
    if (remaining > 0) {
      startVerificationCooldown(remaining, false);
    }
  }

  function startVerificationCooldown(seconds = VERIFICATION_COOLDOWN_SECONDS, persist = true) {
    const btn = getEl('send-verification-btn');
    const btnText = getEl('send-verification-btn-text');
    const hint = getEl('verification-hint');
    if (!btn || !btnText) return;
    if (state.verificationCooldownInterval) {
      clearInterval(state.verificationCooldownInterval);
    }
    if (persist && state.currentUser) {
      sessionStorage.setItem(getCooldownKey(state.currentUser.uid), String(Date.now() + seconds * 1000));
    }
    let remaining = seconds;
    btn.disabled = true;
    btnText.textContent = `পুনরায় পাঠান (${toBengaliDigits(remaining)} সেকেন্ড)`;
    if (hint) {
      hint.textContent = 'ভেরিফিকেশন ইমেইল পাঠানো হয়েছে। অনুগ্রহ করে ইনবক্স বা স্প্যাম ফোল্ডার দেখুন।';
      showEl('verification-hint');
    }
    state.verificationCooldownInterval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(state.verificationCooldownInterval);
        state.verificationCooldownInterval = null;
        btn.disabled = false;
        btnText.textContent = 'পুনরায় ভেরিফিকেশন ইমেইল পাঠান';
        if (state.currentUser) {
          sessionStorage.removeItem(getCooldownKey(state.currentUser.uid));
        }
        return;
      }
      btnText.textContent = `পুনরায় পাঠান (${toBengaliDigits(remaining)} সেকেন্ড)`;
    }, 1000);
  }

  async function sendVerificationEmail() {
    const user = state.auth.currentUser;
    if (!user) {
      showErrorToast('অনুগ্রহ করে প্রথমে লগিন করুন।');
      return;
    }
    if (user.emailVerified) {
      await checkEmailVerification();
      return;
    }
    const btn = getEl('send-verification-btn');
    if (btn) btn.disabled = true;
    try {
      await user.sendEmailVerification();
      showSuccessToast('ভেরিফিকেশন ইমেইল সফলভাবে পাঠানো হয়েছে।');
      startVerificationCooldown(VERIFICATION_COOLDOWN_SECONDS, true);
    } catch (error) {
      if (btn) btn.disabled = false;
      if (error && error.code === 'auth/too-many-requests') {
        showErrorToast('অনেকবার অনুরোধ করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।');
      } else {
        showErrorToast('ভেরিফিকেশন ইমেইল পাঠাতে ব্যর্থ হয়েছে।');
      }
    }
  }

  async function checkEmailVerification() {
    const user = state.auth.currentUser;
    if (!user) return false;
    const btn = getEl('check-verified-btn');
    const btnText = getEl('check-verified-btn-text');
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = 'যাচাই করা হচ্ছে...';
    try {
      await user.reload();
      const refreshedUser = state.auth.currentUser;
      state.currentUser = refreshedUser;
      if (refreshedUser && refreshedUser.emailVerified) {
        showSuccessToast('ইমেইল ভেরিফিকেশন সফলভাবে সম্পন্ন হয়েছে!');
        if (state.verificationCooldownInterval) {
          clearInterval(state.verificationCooldownInterval);
        }
        hideEl('email-verification-section');
        await checkResellerDocument(refreshedUser);
        if (state.prices) renderSubscriptionCards();
        return true;
      }
      showToast('আপনার ইমেইল এখনো ভেরিফাই হয়নি। অনুগ্রহ করে ইমেইলের লিংকে ক্লিক করে আবার চেষ্টা করুন।', 'warning');
      return false;
    } catch (_) {
      showErrorToast('ইমেইল ভেরিফিকেশন স্ট্যাটাস রিফ্রেশ করা যায়নি।');
      return false;
    } finally {
      if (btn) btn.disabled = false;
      if (btnText) btnText.textContent = 'আমি ইমেইল ভেরিফাই করেছি';
    }
  }

  // ==========================================================================
  // Reseller Document & Current Subscription Status
  // ==========================================================================
  async function checkResellerDocument(user) {
    if (!user || !user.emailVerified) return null;
    showEl('subscription-status-section');
    showEl('status-skeleton');
    hideEl('status-content');
    try {
      const snap = await state.db.collection('reseller').doc(user.uid).get();
      if (!snap.exists) {
        window.location.href = '/next-signup';
        return null;
      }
      const data = snap.data() || {};
      const isEligible = data.eligible !== false && data.isBlocked !== true && data.status !== 'suspended';
      // FIX: Timestamp -> ms
      state.resellerData = {
        uid: user.uid,
        balance: Number(data.balance) || 0,
        profileUnlockedUntil: timestampToMs(data.profileUnlockedUntil),
        eligible: isEligible
      };
      updateBalanceUI(state.resellerData.balance);
      loadCurrentSubscription();
      hideEl('status-skeleton');
      showEl('status-content');
      return state.resellerData;
    } catch (_) {
      hideEl('status-skeleton');
      showErrorToast('রিসেলার অ্যাকাউন্টের তথ্য লোড করা যায়নি।');
      return null;
    }
  }

  function updateBalanceUI(balance) {
    const formatted = formatTaka(balance);
    const bigBalance = getEl('reseller-balance-display');
    const pillBalance = getEl('header-balance-value');
    if (bigBalance) bigBalance.textContent = formatted;
    if (pillBalance) pillBalance.textContent = formatted;
    showEl('header-balance-pill');
  }

  function clearCountdown() {
    if (state.countdownInterval) {
      clearInterval(state.countdownInterval);
      state.countdownInterval = null;
    }
  }

  function loadCurrentSubscription() {
    clearCountdown();
    if (!state.resellerData) return;
    const expiryMs = state.resellerData.profileUnlockedUntil;
    const badgeEl = getEl('subscription-status-badge');
    const activeBox = getEl('active-subscription-details');
    const inactiveBox = getEl('inactive-subscription-details');
    const inactiveMsg = getEl('inactive-subscription-message');
    const expiryDateEl = getEl('subscription-expiry-date');
    const now = Date.now();
    if (typeof expiryMs === 'number' && expiryMs > now) {
      if (badgeEl) {
        badgeEl.textContent = 'সক্রিয় সাবস্ক্রিপশন';
        badgeEl.className = 'status-pill status-pill-success';
      }
      if (expiryDateEl) {
        expiryDateEl.textContent = formatBengaliDate(expiryMs);
      }
      if (activeBox) activeBox.classList.remove('hidden');
      if (inactiveBox) inactiveBox.classList.add('hidden');
      startSubscriptionCountdown(expiryMs);
    } else {
      if (badgeEl) {
        badgeEl.textContent = 'সক্রিয় নয়';
        badgeEl.className = 'status-pill status-pill-warning';
      }
      if (inactiveMsg) {
        inactiveMsg.textContent = 'আপনার কোনো সক্রিয় সাবস্ক্রিপশন নেই';
      }
      if (activeBox) activeBox.classList.add('hidden');
      if (inactiveBox) inactiveBox.classList.remove('hidden');
    }
  }

  function startSubscriptionCountdown(expiryMs) {
    clearCountdown();
    const daysEl = getEl('cd-days');
    const hoursEl = getEl('cd-hours');
    const minutesEl = getEl('cd-minutes');
    const secondsEl = getEl('cd-seconds');
    const daysLeftEl = getEl('subscription-days-left');
    function updateTick() {
      const diff = expiryMs - Date.now();
      if (diff <= 0) {
        clearCountdown();
        loadCurrentSubscription();
        return;
      }
      const days = Math.floor(diff / MS_PER_DAY);
      const hours = Math.floor((diff % MS_PER_DAY) / MS_PER_HOUR);
      const minutes = Math.floor((diff % MS_PER_HOUR) / MS_PER_MINUTE);
      const seconds = Math.floor((diff % MS_PER_MINUTE) / MS_PER_SECOND);
      if (daysEl) daysEl.textContent = padTwoBn(days);
      if (hoursEl) hoursEl.textContent = padTwoBn(hours);
      if (minutesEl) minutesEl.textContent = padTwoBn(minutes);
      if (secondsEl) secondsEl.textContent = padTwoBn(seconds);
      if (daysLeftEl) daysLeftEl.textContent = `${toBengaliDigits(days)} দিন বাকি`;
    }
    updateTick();
    state.countdownInterval = setInterval(updateTick, 1000);
  }

  // ==========================================================================
  // Dynamic Pricing Loader & Card Renderer
  // ==========================================================================
  function getBadgeInfo(months) {
    if (months === 1) return { text: 'Basic Plan', style: 'default' };
    if (months === 2 || months === 3) return { text: 'Flexible Plan', style: 'default' };
    if (months === 4 || months === 5) return { text: 'Value Plan', style: 'default' };
    if (months === 6) return { text: 'Popular Plan', style: 'featured' };
    if (months >= 7 && months <= 11) return { text: 'Extended Plan', style: 'default' };
    return { text: 'Best Value Plan', style: 'best' };
  }

  async function loadSubscriptionPrices() {
    renderPricingSkeletons();
    try {
      const doc = await state.db.collection('prices').doc('subscriptions').get();
      if (!doc.exists) {
        throw new Error('Pricing document not found');
      }
      const data = doc.data() || {};
      const validPrices = {};
      let validCount = 0;
      for (let m = 1; m <= MONTHS_COUNT; m += 1) {
        const raw = data[String(m)];
        const val = Number(raw);
        if (raw !== undefined && raw !== null && Number.isFinite(val) && val > 0) {
          validPrices[m] = val;
          validCount += 1;
        }
      }
      if (validCount === 0) {
        throw new Error('No valid subscription prices found');
      }
      state.prices = validPrices;
      hideEl('pricing-skeleton-grid');
      hideEl('pricing-error-state');
      renderSubscriptionCards();
    } catch (_) {
      hideEl('pricing-skeleton-grid');
      hideEl('pricing-cards-grid');
      showEl('pricing-error-state');
    }
  }

  function renderSubscriptionCards() {
    const grid = getEl('pricing-cards-grid');
    if (!grid || !state.prices) return;
    grid.textContent = '';
    const isLoggedIn = Boolean(state.currentUser);
    const isVerified = Boolean(state.currentUser && state.currentUser.emailVerified);
    const hasReseller = Boolean(state.resellerData);
    const isEligible = Boolean(state.resellerData && state.resellerData.eligible);
    const oneMonthPrice = state.prices[1] || null;
    for (let months = 1; months <= MONTHS_COUNT; months += 1) {
      const price = state.prices[months];
      if (!price) continue;
      const days = months * DAYS_PER_MONTH;
      const badge = getBadgeInfo(months);
      const card = document.createElement('article');
      card.className = 'pricing-card';
      if (months === 6) card.classList.add('featured-popular');
      if (months === 12) card.classList.add('featured-best');
      const badgeEl = document.createElement('span');
      badgeEl.className = 'plan-badge';
      if (badge.style === 'featured') badgeEl.classList.add('plan-badge-featured');
      if (badge.style === 'best') badgeEl.classList.add('plan-badge-best');
      badgeEl.textContent = badge.text;
      card.appendChild(badgeEl);
      const header = document.createElement('div');
      header.className = 'plan-header';
      const title = document.createElement('h3');
      title.className = 'plan-title';
      title.textContent = `${toBengaliDigits(months)} মাসের সাবস্ক্রিপশন`;
      const daysEl = document.createElement('p');
      daysEl.className = 'plan-days';
      daysEl.textContent = `মেয়াদ: ${toBengaliDigits(days)} দিন`;
      header.appendChild(title);
      header.appendChild(daysEl);
      card.appendChild(header);
      const priceBlock = document.createElement('div');
      priceBlock.className = 'plan-price-block';
      const totalPriceEl = document.createElement('div');
      totalPriceEl.className = 'plan-total-price';
      totalPriceEl.textContent = formatTaka(price);
      priceBlock.appendChild(totalPriceEl);
      const monthlyAvg = price / months;
      const avgEl = document.createElement('div');
      avgEl.className = 'plan-meta-calc';
      avgEl.textContent = `কার্যকর মাসিক খরচ: ${formatTaka(monthlyAvg)}/মাস`;
      priceBlock.appendChild(avgEl);
      if (months === 12 && oneMonthPrice) {
        const twelveMonthAtBase = oneMonthPrice * 12;
        if (price < twelveMonthAtBase) {
          const saved = twelveMonthAtBase - price;
          const compEl = document.createElement('div');
          compEl.className = 'plan-comparison-note';
          compEl.textContent = `১ মাসের মূল্যের (${formatTaka(oneMonthPrice)} × ১২ = ${formatTaka(twelveMonthAtBase)}) তুলনায় সাশ্রয়: ${formatTaka(saved)}`;
          priceBlock.appendChild(compEl);
        }
      }
      card.appendChild(priceBlock);
      if (isLoggedIn && isVerified && hasReseller) {
        const currentBalance = state.resellerData.balance;
        const affBox = document.createElement('div');
        const canAfford = currentBalance >= price;
        affBox.className = `affordability-box ${canAfford ? 'affordability-ok' : 'affordability-low'}`;
        const line1 = document.createElement('span');
        line1.textContent = `উপলব্ধ ব্যালেন্স: ${formatTaka(currentBalance)} | প্ল্যান: ${formatTaka(price)}`;
        affBox.appendChild(line1);
        const line2 = document.createElement('strong');
        if (canAfford) {
          line2.textContent = `ক্রয়ের পর অবশিষ্ট থাকবে: ${formatTaka(currentBalance - price)}`;
        } else {
          line2.textContent = `অতিরিক্ত প্রয়োজন: ${formatTaka(price - currentBalance)}`;
        }
        affBox.appendChild(line2);
        card.appendChild(affBox);
      }
      const ul = document.createElement('ul');
      ul.className = 'benefits-list';
      CORE_BENEFITS.forEach((benefitText) => {
        const li = document.createElement('li');
        const checkWrap = document.createElement('span');
        checkWrap.className = 'benefit-check';
        checkWrap.appendChild(createSvgElement('<polyline points="20 6 9 17 4 12" />', '0 0 24 24', '2.5'));
        const span = document.createElement('span');
        span.textContent = benefitText;
        li.appendChild(checkWrap);
        li.appendChild(span);
        ul.appendChild(li);
      });
      card.appendChild(ul);
      if (!isLoggedIn) {
        const loginLink = document.createElement('a');
        loginLink.href = '/login';
        loginLink.className = 'btn-primary card-cta-btn';
        loginLink.textContent = 'লগিন করুন';
        card.appendChild(loginLink);
      } else if (!isVerified) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primary card-cta-btn';
        btn.disabled = true;
        btn.textContent = 'ইমেইল ভেরিফাই করুন';
        card.appendChild(btn);
      } else if (!hasReseller || !isEligible) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primary card-cta-btn';
        btn.disabled = true;
        btn.textContent = 'অ্যাকাউন্ট অনুমোদিত নয়';
        card.appendChild(btn);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-primary card-cta-btn';
        btn.textContent = 'সাবস্ক্রিপশন নিন';
        btn.addEventListener('click', () => openPurchaseConfirmation(months));
        card.appendChild(btn);
      }
      grid.appendChild(card);
    }
    showEl('pricing-cards-grid');
  }

  // ==========================================================================
  // Purchase Validation, Confirmation & Atomic Firestore Transaction
  // ==========================================================================
  async function openPurchaseConfirmation(months) {
    const user = state.auth.currentUser;
    if (!user) {
      window.location.href = '/login';
      return;
    }
    try {
      await user.reload();
    } catch (_) {
      showErrorToast('সেশন যাচাই করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      return;
    }
    const freshUser = state.auth.currentUser;
    if (!freshUser || !freshUser.emailVerified) {
      showErrorToast('সাবস্ক্রিপশন নেওয়ার আগে আপনার ইমেইল ভেরিফাই করা বাধ্যতামূলক।');
      await handleAuthStateChange(freshUser);
      return;
    }
    if (!state.resellerData || !state.resellerData.eligible) {
      showErrorToast('আপনার রিসেলার অ্যাকাউন্টটি সাবস্ক্রিপশন কেনার জন্য উপযুক্ত নয়।');
      return;
    }
    if (!Number.isInteger(months) || months < 1 || months > 12 || !state.prices || !state.prices[months]) {
      showErrorToast('নির্বাচিত সাবস্ক্রিপশন প্ল্যানটি বৈধ নয়।');
      return;
    }
    const price = state.prices[months];
    const currentBalance = state.resellerData.balance;
    if (currentBalance < price) {
      getEl('error-required-balance').textContent = formatTaka(price);
      getEl('error-current-balance').textContent = formatTaka(currentBalance);
      getEl('error-shortfall-balance').textContent = formatTaka(price - currentBalance);
      openModal('insufficient-balance-modal');
      return;
    }
    state.selectedMonths = months;
    const now = Date.now();
    const durationMs = DAYS_PER_MONTH * 24 * 60 * 60 * 1000 * months;
    const currentExpiry = state.resellerData.profileUnlockedUntil;
    const hasActiveSub = typeof currentExpiry === 'number' && currentExpiry > now;
    const baseTime = hasActiveSub ? currentExpiry : now;
    const estimatedExpiry = baseTime + durationMs;
    getEl('confirm-plan-duration').textContent = `${toBengaliDigits(months)} মাসের সাবস্ক্রিপশন (${toBengaliDigits(months * DAYS_PER_MONTH)} দিন)`;
    getEl('confirm-plan-price').textContent = formatTaka(price);
    getEl('confirm-current-balance').textContent = formatTaka(currentBalance);
    getEl('confirm-remaining-balance').textContent = formatTaka(currentBalance - price);
    getEl('confirm-estimated-expiry').textContent = formatBengaliDate(estimatedExpiry);
    const currentExpiryRow = getEl('confirm-current-expiry-row');
    if (hasActiveSub) {
      getEl('confirm-current-expiry').textContent = formatBengaliDate(currentExpiry);
      if (currentExpiryRow) currentExpiryRow.classList.remove('hidden');
    } else if (currentExpiryRow) {
      currentExpiryRow.classList.add('hidden');
    }
    openModal('purchase-confirm-modal');
  }

  async function executeAtomicPurchase() {
    if (state.isPurchasing || !state.selectedMonths) return;
    const user = state.auth.currentUser;
    if (!user) {
      showErrorToast('আপনার সেশন শেষ হয়ে গেছে। অনুগ্রহ করে আবার লগিন করুন।');
      return;
    }
    const months = state.selectedMonths;
    if (!Number.isInteger(months) || months < 1 || months > 12) {
      showErrorToast('অবৈধ সাবস্ক্রিপশন মেয়াদ।');
      return;
    }
    const confirmBtn = getEl('confirm-purchase-btn');
    const confirmBtnText = getEl('confirm-purchase-btn-text');
    const cancelBtn = getEl('cancel-purchase-btn');
    state.isPurchasing = true;
    if (confirmBtn) confirmBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    if (confirmBtnText) confirmBtnText.textContent = 'সাবস্ক্রিপশন সক্রিয় করা হচ্ছে...';
    try {
      await user.reload();
      const verifiedUser = state.auth.currentUser;
      if (!verifiedUser || !verifiedUser.emailVerified) {
        throw new Error('ইমেইল ভেরিফাইড নয়। অনুগ্রহ করে ইমেইল ভেরিফাই করুন।');
      }
      const resellerRef = state.db.collection('reseller').doc(verifiedUser.uid);
      const pricesRef = state.db.collection('prices').doc('subscriptions');

      const txResult = await state.db.runTransaction(async (transaction) => {
        const [resellerDoc, pricesDoc] = await Promise.all([
          transaction.get(resellerRef),
          transaction.get(pricesRef)
        ]);
        if (!resellerDoc.exists) {
          throw new Error('RESELLER_NOT_FOUND');
        }
        if (!pricesDoc.exists) {
          throw new Error('PRICES_NOT_FOUND');
        }
        const reseller = resellerDoc.data() || {};
        const prices = pricesDoc.data() || {};
        const isEligible = reseller.eligible !== false && reseller.isBlocked !== true && reseller.status !== 'suspended';
        if (!isEligible) {
          throw new Error('NOT_ELIGIBLE');
        }
        const price = Number(prices[String(months)]);
        if (!Number.isFinite(price) || price <= 0) {
          throw new Error('INVALID_PRICE');
        }
        const currentBalance = Number(reseller.balance) || 0;
        if (currentBalance < price) {
          throw new Error('INSUFFICIENT_BALANCE');
        }
        // FIX: Timestamp -> ms
        const currentExpiry = timestampToMs(reseller.profileUnlockedUntil);
        const clientNow = Date.now();
        const durationMs = DAYS_PER_MONTH * 24 * 60 * 60 * 1000 * months;
        const newExpiry = currentExpiry > clientNow
          ? currentExpiry + durationMs
          : clientNow + durationMs;
        const newBalance = currentBalance - price;

        // FIX: Rules-এ hasOnly(["profileUnlockedUntil","balance"]) তাই updatedAt দেওয়া যাবে না
        // FIX: Timestamp দিয়ে লিখতে হবে, number দিয়ে না
        transaction.update(resellerRef, {
          balance: newBalance,
          profileUnlockedUntil: firebase.firestore.Timestamp.fromMillis(newExpiry)
        });

        // NOTE: subscriptionTransactions লেখা বাদ দেওয়া হয়েছে।
        // কারণ তোমার Rules-এ ওই collection-এর জন্য কোনো match নাই,
        // লিখতে গেলেই পুরা Transaction permission-denied হয়ে যাবে।

        return {
          months,
          amount: price,
          newBalance,
          newExpiry
        };
      });

      closeModal('purchase-confirm-modal');
      showSuccessToast('সাবস্ক্রিপশন সফলভাবে সক্রিয় হয়েছে!');
      getEl('success-plan-name').textContent = `${toBengaliDigits(txResult.months)} মাসের সাবস্ক্রিপশন`;
      getEl('success-amount-deducted').textContent = formatTaka(txResult.amount);
      getEl('success-new-balance').textContent = formatTaka(txResult.newBalance);
      getEl('success-new-expiry').textContent = formatBengaliDate(txResult.newExpiry);
      openModal('purchase-success-modal');
      await checkResellerDocument(verifiedUser);
      renderSubscriptionCards();
      state.selectedMonths = null;
    } catch (error) {
      const msg = error && error.message ? error.message : '';
      if (msg === 'RESELLER_NOT_FOUND') {
        window.location.href = '/next-signup';
        return;
      }
      if (msg === 'INSUFFICIENT_BALANCE') {
        closeModal('purchase-confirm-modal');
        showErrorToast('আপনার অ্যাকাউন্টে পর্যাপ্ত ব্যালেন্স নেই।');
      } else if (msg === 'NOT_ELIGIBLE') {
        showErrorToast('আপনার অ্যাকাউন্টটি এই মুহূর্তে সাবস্ক্রিপশন নেওয়ার জন্য অনুমোদিত নয়।');
      } else if (msg === 'INVALID_PRICE' || msg === 'PRICES_NOT_FOUND') {
        showErrorToast('সাবস্ক্রিপশনের মূল্য যাচাই করা যায়নি।');
      } else if (error && error.code === 'permission-denied') {
        showErrorToast('নিরাপত্তা নীতির কারণে লেনদেনটি অনুমোদিত হয়নি।');
      } else {
        showErrorToast(msg || 'সাবস্ক্রিপশন ক্রয় সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      state.isPurchasing = false;
      if (confirmBtn) confirmBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = false;
      if (confirmBtnText) confirmBtnText.textContent = 'নিশ্চিত করুন ও সাবস্ক্রিপশন কিনুন';
    }
  }

  // ==========================================================================
  // Event Binding & Page Bootstrap
  // ==========================================================================
  function bindEvents() {
    const sendVerifyBtn = getEl('send-verification-btn');
    if (sendVerifyBtn) sendVerifyBtn.addEventListener('click', sendVerificationEmail);
    const checkVerifyBtn = getEl('check-verified-btn');
    if (checkVerifyBtn) checkVerifyBtn.addEventListener('click', checkEmailVerification);
    const retryPricesBtn = getEl('retry-prices-btn');
    if (retryPricesBtn) retryPricesBtn.addEventListener('click', loadSubscriptionPrices);
    const confirmPurchaseBtn = getEl('confirm-purchase-btn');
    if (confirmPurchaseBtn) confirmPurchaseBtn.addEventListener('click', executeAtomicPurchase);
    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => {
        if (state.isPurchasing) return;
        closeModal(el.getAttribute('data-close-modal'));
      });
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop && !state.isPurchasing) {
          closeModal(backdrop.id);
        }
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !state.isPurchasing) {
        const openModalEl = document.querySelector('.modal-backdrop:not(.hidden)');
        if (openModalEl) {
          closeModal(openModalEl.id);
        }
      }
    });
  }

  async function initSubscriptionPage() {
    bindEvents();
    try {
      ensureFirebaseInitialized();
    } catch (error) {
      hideEl('pricing-skeleton-grid');
      const errEl = getEl('pricing-error-message');
      if (errEl) errEl.textContent = error.message;
      showEl('pricing-error-state');
      showErrorToast(error.message);
      loadFooter();
      return;
    }
    initAuthListener();
    await loadSubscriptionPrices();
    loadFooter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSubscriptionPage);
  } else {
    initSubscriptionPage();
  }
})();
