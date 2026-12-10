import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";

import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

import {
  getDistricts,
  getUpazilas,
  getDivisionByDistrict
} from "./location.js";

const firebaseConfig = {
  apiKey: "AIzaSyBRSt2aoSJ-lumYAWGAXE6ncui7__TqJ4E",
  authDomain: "sera-product.firebaseapp.com",
  projectId: "sera-product",
  storageBucket: "sera-product.firebasestorage.app",
  messagingSenderId: "516762224598",
  appId: "1:516762224598:web:b6a571f355a8a4a97c0677",
  measurementId: "G-RLMWH43FXX"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const WORKER_NOTIFICATION_URL = "https://sera-product-order-notifier.support-seraproduct.workers.dev/api/order-notification";
const WORKER_CLIENT_TOKEN = "Sera-2026-Checkout-9XkL2mQ8vR4tY7pZ";
const CART_STORAGE_KEY = "sera_product_cart";

let cartProducts = [];
let deleteIndexTarget = null;
let appliedDiscount = null;
let createdOrderSnapshot = null;
let isSubmittingOrder = false;
const notifiedOrderIds = new Set();

// Location Selection State
let allDistricts = [];
let currentUpazilas = [];
let selectedDivision = "";
let selectedDistrict = "";
let selectedUpazila = "";

// ==========================================
// DOM ELEMENTS
// ==========================================
const loadingOverlay = document.getElementById("loading-overlay");
const loadingText = document.getElementById("loading-text");

const lockedScreen = document.getElementById("locked-screen");
const emptyCartScreen = document.getElementById("empty-cart-screen");
const errorScreen = document.getElementById("error-screen");
const errorMessageEl = document.getElementById("error-message");

const checkoutSection = document.getElementById("checkout-section");
const productListContainer = document.getElementById("product-list");

const checkoutForm = document.getElementById("checkout-form");
const nameInput = document.getElementById("name");
const phoneInput = document.getElementById("phone");
const deliverySiteSelect = document.getElementById("delivery-site");
const noteInput = document.getElementById("note");

// Location Searchable Select Elements
const jelaSelectContainer = document.getElementById("jela-select");
const jelaInput = document.getElementById("jela");
const jelaTriggerBtn = document.getElementById("jela-trigger");
const jelaTextEl = document.getElementById("jela-text");
const jelaDropdown = document.getElementById("jela-dropdown");
const jelaSearchInput = document.getElementById("jela-search");
const jelaOptionsList = document.getElementById("jela-options");

const thanaSelectContainer = document.getElementById("thana-select");
const thanaInput = document.getElementById("thana");
const thanaTriggerBtn = document.getElementById("thana-trigger");
const thanaTextEl = document.getElementById("thana-text");
const thanaDropdown = document.getElementById("thana-dropdown");
const thanaSearchInput = document.getElementById("thana-search");
const thanaOptionsList = document.getElementById("thana-options");

const promoInput = document.getElementById("promo-code");
const applyPromoBtn = document.getElementById("apply-promo-btn");
const promoMessageEl = document.getElementById("promo-message");

const summarySubtotalEl = document.getElementById("summary-subtotal");
const summaryDeliveryEl = document.getElementById("summary-delivery");
const summaryDiscountEl = document.getElementById("summary-discount");
const summaryTotalEl = document.getElementById("summary-total");

const submitOrderBtn = document.getElementById("submit-order-btn");

const deleteModal = document.getElementById("delete-modal");
const cancelDeleteBtn = document.getElementById("cancel-delete-btn");
const confirmDeleteBtn = document.getElementById("confirm-delete-btn");

const successModal = document.getElementById("success-modal");
const successTitle = document.getElementById("success-message-title");
const toastNotification = document.getElementById("toast-notification");

// ==========================================
// HELPER FUNCTIONS
// ==========================================
function toBanglaNum(value) {
  if (value === null || value === undefined) return "০";

  const digits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

  return String(value).replace(/\d/g, digit => digits[Number(digit)]);
}

function formatCurrency(amount) {
  const number = Number(amount) || 0;
  const formatted = new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 2
  }).format(number);

  return `৳${toBanglaNum(formatted)}`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function showToast(message) {
  if (!toastNotification) {
    alert(message);
    return;
  }

  toastNotification.textContent = message;
  toastNotification.classList.remove("hidden");

  setTimeout(() => {
    toastNotification.classList.add("hidden");
  }, 3000);
}

function showLoader(message = "তথ্য লোড হচ্ছে...") {
  if (loadingText) loadingText.textContent = message;
  if (loadingOverlay) loadingOverlay.classList.remove("hidden");
}

function hideLoader() {
  if (loadingOverlay) loadingOverlay.classList.add("hidden");
}

function showError(message) {
  if (errorMessageEl) errorMessageEl.textContent = message;
  if (errorScreen) errorScreen.classList.remove("hidden");
}

function getProductUnitPrice(product) {
  const quantity = Math.max(1, Number(product.quantity) || 1);
  const totalPrice = Number(product.productPrice) || 0;

  // কার্টে productPrice-এ পণ্যের মোট দাম সংরক্ষিত থাকে
  return totalPrice / quantity;
}

// ==========================================
// SEARCHABLE LOCATION SELECT
// ==========================================
function closeLocationDropdown(type) {
  if (type === "jela" && jelaSelectContainer && jelaDropdown && jelaTriggerBtn) {
    jelaSelectContainer.classList.remove("is-open");
    jelaDropdown.classList.add("hidden");
    jelaTriggerBtn.setAttribute("aria-expanded", "false");
  }

  if (type === "thana" && thanaSelectContainer && thanaDropdown && thanaTriggerBtn) {
    thanaSelectContainer.classList.remove("is-open");
    thanaDropdown.classList.add("hidden");
    thanaTriggerBtn.setAttribute("aria-expanded", "false");
  }
}

function closeAllLocationDropdowns() {
  closeLocationDropdown("jela");
  closeLocationDropdown("thana");
}

function filterLocationItems(items, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return items;

  return items.filter(item =>
    item.en.toLowerCase().includes(q) ||
    item.bn.toLowerCase().includes(q)
  );
}

function renderDistrictOptions(query = "") {
  if (!jelaOptionsList) return;

  const filtered = filterLocationItems(allDistricts, query);
  jelaOptionsList.innerHTML = "";

  if (filtered.length === 0) {
    const emptyEl = document.createElement("li");
    emptyEl.className = "searchable-select-empty";
    emptyEl.textContent = "কোনো জেলা পাওয়া যায়নি";
    jelaOptionsList.appendChild(emptyEl);
    return;
  }

  const fragment = document.createDocumentFragment();

  filtered.forEach(district => {
    const li = document.createElement("li");
    li.className = "searchable-select-option";
    li.setAttribute("role", "option");
    li.dataset.en = district.en;
    li.dataset.bn = district.bn;
    li.textContent = `${district.en} (${district.bn})`;

    if (selectedDistrict === district.en) {
      li.classList.add("is-selected");
      li.setAttribute("aria-selected", "true");
    } else {
      li.setAttribute("aria-selected", "false");
    }

    fragment.appendChild(li);
  });

  jelaOptionsList.appendChild(fragment);
}

function renderUpazilaOptions(query = "") {
  if (!thanaOptionsList) return;

  const filtered = filterLocationItems(currentUpazilas, query);
  thanaOptionsList.innerHTML = "";

  if (filtered.length === 0) {
    const emptyEl = document.createElement("li");
    emptyEl.className = "searchable-select-empty";
    emptyEl.textContent = "কোনো থানা / উপজেলা পাওয়া যায়নি";
    thanaOptionsList.appendChild(emptyEl);
    return;
  }

  const fragment = document.createDocumentFragment();

  filtered.forEach(upazila => {
    const li = document.createElement("li");
    li.className = "searchable-select-option";
    li.setAttribute("role", "option");
    li.dataset.en = upazila.en;
    li.dataset.bn = upazila.bn;
    li.textContent = `${upazila.en} (${upazila.bn})`;

    if (selectedUpazila === upazila.en) {
      li.classList.add("is-selected");
      li.setAttribute("aria-selected", "true");
    } else {
      li.setAttribute("aria-selected", "false");
    }

    fragment.appendChild(li);
  });

  thanaOptionsList.appendChild(fragment);
}

function resetUpazilaSelection(disableSelect = true) {
  selectedUpazila = "";
  currentUpazilas = [];

  if (thanaInput) thanaInput.value = "";
  if (thanaSearchInput) thanaSearchInput.value = "";
  if (thanaOptionsList) thanaOptionsList.innerHTML = "";

  if (thanaTriggerBtn) {
    thanaTriggerBtn.disabled = disableSelect;
    thanaTriggerBtn.classList.add("is-placeholder");
  }

  if (thanaTextEl) {
    thanaTextEl.textContent = disableSelect
      ? "আগে জেলা নির্বাচন করুন"
      : "থানা / উপজেলা নির্বাচন করুন";
  }

  closeLocationDropdown("thana");
}

function selectDistrict(districtEn, districtBn) {
  const isDistrictChanged = selectedDistrict !== districtEn;

  selectedDistrict = districtEn;

  const divisionObj = getDivisionByDistrict(districtEn);
  selectedDivision = divisionObj ? divisionObj.en : "";

  if (jelaInput) jelaInput.value = districtEn;
  if (jelaTextEl) jelaTextEl.textContent = `${districtEn} (${districtBn})`;
  if (jelaTriggerBtn) jelaTriggerBtn.classList.remove("is-placeholder");

  closeLocationDropdown("jela");

  if (isDistrictChanged) {
    resetUpazilaSelection(true);

    const loadedUpazilas = getUpazilas(districtEn);
    currentUpazilas = loadedUpazilas;

    if (loadedUpazilas.length > 0 && thanaTriggerBtn && thanaTextEl) {
      thanaTriggerBtn.disabled = false;
      thanaTextEl.textContent = "থানা / উপজেলা নির্বাচন করুন";
      renderUpazilaOptions("");
    }
  }
}

function selectUpazila(upazilaEn, upazilaBn) {
  selectedUpazila = upazilaEn;

  if (thanaInput) thanaInput.value = upazilaEn;
  if (thanaTextEl) thanaTextEl.textContent = `${upazilaEn} (${upazilaBn})`;
  if (thanaTriggerBtn) thanaTriggerBtn.classList.remove("is-placeholder");

  closeLocationDropdown("thana");
}

function initializeLocationSelectors() {
  allDistricts = getDistricts();
  selectedDivision = "";
  selectedDistrict = "";
  selectedUpazila = "";

  if (jelaInput) jelaInput.value = "";
  if (jelaTextEl) jelaTextEl.textContent = "জেলা নির্বাচন করুন";
  if (jelaTriggerBtn) jelaTriggerBtn.classList.add("is-placeholder");

  resetUpazilaSelection(true);
  renderDistrictOptions("");
}

if (jelaTriggerBtn) {
  jelaTriggerBtn.addEventListener("click", () => {
    const isOpen = jelaSelectContainer?.classList.contains("is-open");

    closeAllLocationDropdowns();

    if (!isOpen && jelaSelectContainer && jelaDropdown) {
      jelaSelectContainer.classList.add("is-open");
      jelaDropdown.classList.remove("hidden");
      jelaTriggerBtn.setAttribute("aria-expanded", "true");

      if (jelaSearchInput) {
        jelaSearchInput.value = "";
        renderDistrictOptions("");
        setTimeout(() => jelaSearchInput.focus(), 0);
      }
    }
  });
}

if (thanaTriggerBtn) {
  thanaTriggerBtn.addEventListener("click", () => {
    if (thanaTriggerBtn.disabled || !selectedDistrict) return;

    const isOpen = thanaSelectContainer?.classList.contains("is-open");

    closeAllLocationDropdowns();

    if (!isOpen && thanaSelectContainer && thanaDropdown) {
      thanaSelectContainer.classList.add("is-open");
      thanaDropdown.classList.remove("hidden");
      thanaTriggerBtn.setAttribute("aria-expanded", "true");

      if (thanaSearchInput) {
        thanaSearchInput.value = "";
        renderUpazilaOptions("");
        setTimeout(() => thanaSearchInput.focus(), 0);
      }
    }
  });
}

if (jelaSearchInput) {
  jelaSearchInput.addEventListener("input", event => {
    renderDistrictOptions(event.target.value);
  });
}

if (thanaSearchInput) {
  thanaSearchInput.addEventListener("input", event => {
    renderUpazilaOptions(event.target.value);
  });
}

if (jelaOptionsList) {
  jelaOptionsList.addEventListener("click", event => {
    const optionEl = event.target.closest(".searchable-select-option");
    if (!optionEl) return;

    selectDistrict(optionEl.dataset.en, optionEl.dataset.bn);
  });
}

if (thanaOptionsList) {
  thanaOptionsList.addEventListener("click", event => {
    const optionEl = event.target.closest(".searchable-select-option");
    if (!optionEl) return;

    selectUpazila(optionEl.dataset.en, optionEl.dataset.bn);
  });
}

document.addEventListener("click", event => {
  if (
    jelaSelectContainer &&
    !jelaSelectContainer.contains(event.target)
  ) {
    closeLocationDropdown("jela");
  }

  if (
    thanaSelectContainer &&
    !thanaSelectContainer.contains(event.target)
  ) {
    closeLocationDropdown("thana");
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeAllLocationDropdowns();
  }
});

// ==========================================
// TELEGRAM ORDER NOTIFICATION (NON-BLOCKING)
// অর্ডার সেভ হওয়ার পর শুধু orderId Worker-এ পাঠাবে
// ব্যর্থ হলেও Checkout Success Flow নষ্ট করবে না
// ==========================================
async function sendOrderNotification(orderId) {
  if (!orderId || notifiedOrderIds.has(orderId)) return;

  if (
    !WORKER_NOTIFICATION_URL ||
    WORKER_NOTIFICATION_URL.includes("YOUR_WORKER_SUBDOMAIN")
  ) {
    console.warn("Telegram Worker URL সেট করা হয়নি।");
    return;
  }

  notifiedOrderIds.add(orderId);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(WORKER_NOTIFICATION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Checkout-Token": WORKER_CLIENT_TOKEN
      },
      body: JSON.stringify({ orderId }),
      keepalive: true,
      signal: controller.signal
    });

    const data = await response.json().catch(() => null);

    if (!response.ok || !data || data.success !== true) {
      console.error("Telegram notification error:", {
        status: response.status,
        orderId,
        response: data
      });
    }
  } catch (error) {
    console.error("Telegram notification request failed:", {
      orderId,
      error: error?.message || error
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

// ==========================================
// LOCAL STORAGE CART
// Expected format:
// {
//   "productItem": [
//     {
//       "productId": "...",
//       "productName": "...",
//       "productImage": "...",
//       "productPrice": 100,
//       "quantity": 1,
//       "freeDelivery": false,
//       "variants": [],
//       "warranty": ""
//     }
//   ]
// }
// ==========================================
function readCartFromLocalStorage() {
  try {
    const rawData = localStorage.getItem(CART_STORAGE_KEY);

    if (!rawData) return [];

    const parsedData = JSON.parse(rawData);

    // আগের নির্ধারিত object format
    if (parsedData && Array.isArray(parsedData.productItem)) {
      return parsedData.productItem;
    }

    // যদি LocalStorage-এ সরাসরি array রাখা থাকে
    if (Array.isArray(parsedData)) {
      return parsedData;
    }

    return [];
  } catch (error) {
    console.error("LocalStorage cart read error:", error);
    showToast("কার্টের তথ্য পড়া যায়নি।");
    return [];
  }
}

function saveCartToLocalStorage() {
  try {
    localStorage.setItem(
      CART_STORAGE_KEY,
      JSON.stringify({
        productItem: cartProducts
      })
    );

    // একই সাইটের অন্য পেজে কার্ট আপডেটের সংকেত
    window.dispatchEvent(
      new CustomEvent("sera-cart-updated", {
        detail: { productItem: cartProducts }
      })
    );

    return true;
  } catch (error) {
    console.error("LocalStorage cart save error:", error);
    showToast("কার্ট আপডেট করা যায়নি।");
    return false;
  }
}

// ==========================================
// INITIALIZATION
// কোনো Login / Auth / Buyer Profile দরকার নেই
// ==========================================
function initializeCheckout() {
  hideLoader();

  if (lockedScreen) lockedScreen.classList.add("hidden");
  if (errorScreen) errorScreen.classList.add("hidden");

  initializeLocationSelectors();

  cartProducts = readCartFromLocalStorage()
    .filter(product =>
      product &&
      typeof product === "object" &&
      Number(product.productPrice) >= 0
    )
    .map(product => ({
      ...product,
      quantity: Math.max(1, Math.floor(Number(product.quantity) || 1)),
      productPrice: Number(product.productPrice) || 0
    }));

  renderProductCards();
  recalculateTotals();

  loadFooter();
}

document.addEventListener("DOMContentLoaded", initializeCheckout);

// ==========================================
// PRODUCT CARDS RENDER
// ==========================================
function renderProductCards() {
  if (!productListContainer) return;

  productListContainer.innerHTML = "";

  if (cartProducts.length === 0) {
    if (checkoutSection) checkoutSection.classList.add("hidden");
    if (emptyCartScreen) emptyCartScreen.classList.remove("hidden");
    recalculateTotals();
    return;
  }

  if (emptyCartScreen) emptyCartScreen.classList.add("hidden");
  if (checkoutSection) checkoutSection.classList.remove("hidden");

  // DOM fragment ব্যবহার করে একসঙ্গে কার্ড যোগ করা হচ্ছে
  const fragment = document.createDocumentFragment();

  cartProducts.forEach((product, index) => {
    const card = document.createElement("div");
    card.className = "product-card";

    const quantity = Math.max(1, Number(product.quantity) || 1);
    const productName = escapeHTML(product.productName || "পণ্য");
    const productImage = escapeHTML(
      product.productImage || "https://seraproduct.com/photo/logo.png"
    );

    const variantsHTML = Array.isArray(product.variants)
      ? product.variants.map(variant => `
          <span class="badge badge-variant">
            ${escapeHTML(variant.name || "")}: ${escapeHTML(variant.value || "")}
          </span>
        `).join(" ")
      : "";

    const freeDeliveryHTML = product.freeDelivery === true
      ? '<span class="badge badge-free-delivery">ফ্রি ডেলিভারি</span>'
      : "";

    const warrantyHTML = product.warranty
      ? `<span>ওয়ারেন্টি: ${escapeHTML(product.warranty)}</span>`
      : "";

    card.innerHTML = `
      <img
        src="${productImage}"
        alt="${productName}"
        class="product-img"
        onerror="this.onerror=null;this.src='https://seraproduct.com/photo/logo.png'"
      >

      <div class="product-details">
        <h3 class="product-title">${productName}</h3>

        <div class="product-price">
          ${formatCurrency(product.productPrice)}
        </div>

        <div class="quantity-controller">
          <button
            type="button"
            class="btn-qty btn-minus"
            data-index="${index}"
            ${quantity <= 1 ? "disabled" : ""}
          >-</button>

          <span class="qty-value">${toBanglaNum(quantity)}</span>

          <button
            type="button"
            class="btn-qty btn-plus"
            data-index="${index}"
          >+</button>
        </div>

        <div class="product-meta">
          ${freeDeliveryHTML}
          ${variantsHTML}
          ${warrantyHTML}
        </div>
      </div>

      <button
        type="button"
        class="delete-btn"
        data-index="${index}"
        title="পণ্যটি সরিয়ে ফেলুন"
        aria-label="পণ্যটি সরিয়ে ফেলুন"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
      </button>
    `;

    fragment.appendChild(card);
  });

  productListContainer.appendChild(fragment);
}

// ==========================================
// QUANTITY AND DELETE EVENTS
// Event delegation: প্রতিটি বাটনে আলাদা listener নয়
// ==========================================
if (productListContainer) {
  productListContainer.addEventListener("click", event => {
    const minusButton = event.target.closest(".btn-minus");
    const plusButton = event.target.closest(".btn-plus");
    const deleteButton = event.target.closest(".delete-btn");

    if (minusButton) {
      updateCheckoutQuantity(Number(minusButton.dataset.index), -1);
      return;
    }

    if (plusButton) {
      updateCheckoutQuantity(Number(plusButton.dataset.index), 1);
      return;
    }

    if (deleteButton) {
      deleteIndexTarget = Number(deleteButton.dataset.index);

      if (deleteModal) deleteModal.classList.remove("hidden");
    }
  });
}

// ==========================================
// QUANTITY UPDATE
// ==========================================
async function updateCheckoutQuantity(index, change) {
  if (index < 0 || index >= cartProducts.length) return;

  const product = cartProducts[index];
  const oldQuantity = Math.max(1, Number(product.quantity) || 1);
  const unitPrice = getProductUnitPrice(product);
  const newQuantity = oldQuantity + change;

  if (newQuantity < 1) return;

  cartProducts[index] = {
    ...product,
    quantity: newQuantity,
    productPrice: unitPrice * newQuantity
  };

  if (!saveCartToLocalStorage()) return;

  renderProductCards();
  await validatePromoCode(true);
  recalculateTotals();
}

// ==========================================
// DELETE PRODUCT
// ==========================================
if (cancelDeleteBtn) {
  cancelDeleteBtn.addEventListener("click", () => {
    deleteIndexTarget = null;

    if (deleteModal) deleteModal.classList.add("hidden");
  });
}

if (confirmDeleteBtn) {
  confirmDeleteBtn.addEventListener("click", async () => {
    if (
      deleteIndexTarget === null ||
      deleteIndexTarget < 0 ||
      deleteIndexTarget >= cartProducts.length
    ) {
      return;
    }

    const previousCart = [...cartProducts];

    cartProducts.splice(deleteIndexTarget, 1);

    if (!saveCartToLocalStorage()) {
      cartProducts = previousCart;
      return;
    }

    deleteIndexTarget = null;

    if (deleteModal) deleteModal.classList.add("hidden");

    renderProductCards();
    await validatePromoCode(true);
    recalculateTotals();
  });
}

// ==========================================
// CALCULATION LOGIC
// ==========================================
function calculateSubtotal() {
  return cartProducts.reduce(
    (sum, product) => sum + (Number(product.productPrice) || 0),
    0
  );
}

function calculateDeliveryCharge() {
  const deliverySite = deliverySiteSelect?.value || "";

  if (!deliverySite) return 0;

  let totalDelivery = 0;

  cartProducts.forEach(product => {
    if (product.freeDelivery === true) return;

    if (deliverySite === "inside_dhaka") {
      totalDelivery += 60;
    } else if (deliverySite === "outside_dhaka") {
      totalDelivery += 120;
    }
  });

  return totalDelivery;
}

function recalculateTotals() {
  const subtotal = calculateSubtotal();
  const deliveryCharge = calculateDeliveryCharge();
  const discount = Math.max(0, Number(appliedDiscount) || 0);

  const total = Math.max(0, subtotal + deliveryCharge - discount);

  if (summarySubtotalEl) {
    summarySubtotalEl.textContent = formatCurrency(subtotal);
  }

  if (summaryDeliveryEl) {
    summaryDeliveryEl.textContent = formatCurrency(deliveryCharge);
  }

  if (summaryDiscountEl) {
    summaryDiscountEl.textContent =
      discount > 0 ? `-${formatCurrency(discount)}` : "-৳০";
  }

  if (summaryTotalEl) {
    summaryTotalEl.textContent = formatCurrency(total);
  }

  return { subtotal, deliveryCharge, discount, total };
}

if (deliverySiteSelect) {
  deliverySiteSelect.addEventListener("change", recalculateTotals);
}

// ==========================================
// PROMO CODE VALIDATION
// আগের Firestore promoCode collection ব্যবহার হবে
// Login লাগবে না
// ==========================================
if (applyPromoBtn) {
  applyPromoBtn.addEventListener("click", () => validatePromoCode(false));
}

async function validatePromoCode(silent = false) {
  const code = promoInput?.value.trim() || "";

  if (!code) {
    appliedDiscount = null;

    if (promoMessageEl) {
      promoMessageEl.textContent = "";
      promoMessageEl.className = "promo-message hidden";
    }

    recalculateTotals();
    return;
  }

  if (!silent) showLoader("প্রোমো কোড যাচাই করা হচ্ছে...");

  try {
    const promoRef = doc(db, "promoCode", code);
    const promoSnap = await getDoc(promoRef);
    const subtotal = calculateSubtotal();

    if (!promoSnap.exists()) {
      appliedDiscount = null;
      showPromoMsg("প্রোমো কোডটি সঠিক নয়।", "error");
      if (!silent) hideLoader();
      recalculateTotals();
      return;
    }

    const promoData = promoSnap.data();

    if (
      promoData.shoppingLimit &&
      subtotal < Number(promoData.shoppingLimit)
    ) {
      appliedDiscount = null;

      showPromoMsg(
        `সর্বনিম্ন ${formatCurrency(promoData.shoppingLimit)} এর কেনাকাটায় এই কোডটি প্রযোজ্য।`,
        "error"
      );

      if (!silent) hideLoader();
      recalculateTotals();
      return;
    }

    if (
      promoData.expiredTime &&
      Date.now() > Number(promoData.expiredTime)
    ) {
      appliedDiscount = null;
      showPromoMsg("প্রোমো কোডের মেয়াদ শেষ হয়ে গেছে।", "error");

      if (!silent) hideLoader();
      recalculateTotals();
      return;
    }

    if (Number(promoData.discountPrice) > 0) {
      appliedDiscount = Number(promoData.discountPrice);

      showPromoMsg(
        `প্রোমো কোড সফলভাবে প্রযোজ্য হয়েছে! ${formatCurrency(appliedDiscount)} ডিসকাউন্ট।`,
        "success"
      );
    } else {
      appliedDiscount = null;
      showPromoMsg("প্রোমো কোডটিতে কোনো ডিসকাউন্ট পাওয়া যায়নি।", "error");
    }

    if (!silent) hideLoader();
    recalculateTotals();

  } catch (error) {
    console.error("Promo Error:", error);

    appliedDiscount = null;

    if (!silent) {
      hideLoader();
      showPromoMsg(
        "প্রোমো কোড যাচাই করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ পরীক্ষা করুন।",
        "error"
      );
    }

    recalculateTotals();
  }
}

function showPromoMsg(message, type) {
  if (!promoMessageEl) return;

  promoMessageEl.textContent = message;
  promoMessageEl.className = `promo-message ${type}`;
}

// ==========================================
// ORDER ID GENERATOR
// ==========================================
function generateOrderId() {
  const random7Digit = Math.floor(1000000 + Math.random() * 9000000);
  return `S-P-${random7Digit}-SP-ORDER`;
}

// ==========================================
// ORDER FORM VALIDATION
// ==========================================
function validateOrderForm() {
  const name = nameInput?.value.trim() || "";
  const phone = phoneInput?.value.trim() || "";
  const deliverySite = deliverySiteSelect?.value || "";
  const jela = (selectedDistrict || jelaInput?.value || "").trim();
  const thana = (selectedUpazila || thanaInput?.value || "").trim();
  const divisionObj = jela ? getDivisionByDistrict(jela) : null;
  const vibag = (divisionObj?.en || selectedDivision || "").trim();

  if (!name) {
    showToast("আপনার নাম লিখুন।");
    return false;
  }

  if (!/^01\d{9}$/.test(phone)) {
    showToast("সঠিক ১১ সংখ্যার মোবাইল নাম্বার দিন।");
    return false;
  }

  if (!deliverySite) {
    showToast("ডেলিভারি এরিয়া নির্বাচন করুন।");
    return false;
  }

  if (!jela) {
    showToast("জেলা নির্বাচন করুন।");
    return false;
  }

  if (!thana) {
    showToast("থানা / উপজেলা নির্বাচন করুন।");
    return false;
  }

  if (!vibag) {
    showToast("সঠিক জেলা নির্বাচন করুন।");
    return false;
  }

  if (cartProducts.length === 0) {
    showToast("আপনার কার্টে কোনো পণ্য নেই।");
    return false;
  }

  return true;
}

// ==========================================
// SUBMIT ORDER
// Login UID / buyer profile / database cart নেই
// Order Firestore-এ save হবে
// ==========================================
if (submitOrderBtn) {
  submitOrderBtn.addEventListener("click", submitOrderFlow);
}

if (checkoutForm) {
  checkoutForm.addEventListener("submit", event => {
    event.preventDefault();
    submitOrderFlow();
  });
}

async function submitOrderFlow(event) {
  if (event) event.preventDefault();

  if (isSubmittingOrder) return;
  if (!validateOrderForm()) return;

  // Submit করার আগে LocalStorage থেকে সর্বশেষ কার্ট পড়া
  cartProducts = readCartFromLocalStorage();

  if (cartProducts.length === 0) {
    renderProductCards();
    showToast("আপনার কার্টে কোনো পণ্য নেই।");
    return;
  }

  const name = nameInput.value.trim();
  const phone = phoneInput.value.trim();
  const deliverySite = deliverySiteSelect.value;
  const jela = (selectedDistrict || jelaInput?.value || "").trim();
  const thana = (selectedUpazila || thanaInput?.value || "").trim();
  const divisionObj = getDivisionByDistrict(jela);
  const vibag = (divisionObj?.en || selectedDivision || "").trim();
  const note = noteInput?.value.trim() || "";

  const { subtotal, deliveryCharge, discount, total } = recalculateTotals();

  isSubmittingOrder = true;
  submitOrderBtn.disabled = true;

  try {
    let finalOrderId = null;
    let attempts = 0;

    while (attempts < 10) {
      const tempId = generateOrderId();
      const idRef = doc(db, "id", tempId);

      showLoader(`অর্ডার আইডি তৈরি হচ্ছে... (${toBanglaNum(attempts + 1)})`);

      try {
        await runTransaction(db, async transaction => {
          const idSnap = await transaction.get(idRef);

          if (idSnap.exists()) {
            throw new Error("ORDER_ID_EXISTS");
          }

          // Login UID এখানে আর ব্যবহার হচ্ছে না
          transaction.set(idRef, {
            use: true,
            createdAt: serverTimestamp()
          });
        });

        finalOrderId = tempId;
        break;

      } catch (error) {
        if (error.message === "ORDER_ID_EXISTS") {
          attempts++;
          continue;
        }

        throw error;
      }
    }

    if (!finalOrderId) {
      throw new Error("অর্ডার আইডি তৈরি করা যায়নি। আবার চেষ্টা করুন।");
    }

    showLoader("আপনার অর্ডার জমা হচ্ছে...");

    const orderRef = doc(db, "orders", finalOrderId);

    const orderPayload = {
      orderId: finalOrderId,
      createdAt: serverTimestamp(),
      productItem: cartProducts,
      status: "pending",

      thana,
      jela,
      vibag,
      deliverySite,
      note,
      deliveryCharge: Number(deliveryCharge),
      phone,
      subtotal: Number(subtotal),
      total: Number(total),
      discount: Number(discount),
      name
    };

    console.log("Guest Order Payload:", {
      ...orderPayload,
      createdAt: "serverTimestamp"
    });

    // Order save
    await setDoc(orderRef, orderPayload);

    createdOrderSnapshot = {
      ...orderPayload,
      createdAt: new Date().toISOString()
    };

    // অর্ডার সফলভাবে save হওয়ার পরই কার্ট পরিষ্কার হবে
    cartProducts = [];
    localStorage.removeItem(CART_STORAGE_KEY);

    appliedDiscount = null;

    if (promoInput) promoInput.value = "";

    if (promoMessageEl) {
      promoMessageEl.textContent = "";
      promoMessageEl.className = "promo-message hidden";
    }

    renderProductCards();
    recalculateTotals();

    hideLoader();

    if (successModal) {
      successModal.classList.remove("hidden");
    } else {
      showToast(`অর্ডার সফল হয়েছে! অর্ডার আইডি: ${finalOrderId}`);
    }

    // Order complete হওয়ার পর ডাবল-সাবমিশন বন্ধ থাকবে
    submitOrderBtn.disabled = true;

    // Order Save ও Success Flow সম্পন্ন হওয়ার পর Telegram Notification পাঠানো হচ্ছে
    await sendOrderNotification(finalOrderId);

  } catch (error) {
    console.error("Order Creation Error:", error);

    hideLoader();

    submitOrderBtn.disabled = false;
    isSubmittingOrder = false;

    showToast(
      error.message && error.message !== "ORDER_ID_EXISTS"
        ? error.message
        : "অর্ডার জমা দিতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
    );
  }
}

// ==========================================
// SUCCESS TITLE CLICK: ORDER JSON COPY
// ==========================================
if (successTitle) {
  successTitle.addEventListener("click", async () => {
    if (!createdOrderSnapshot) return;

    try {
      await navigator.clipboard.writeText(
        JSON.stringify(createdOrderSnapshot, null, 2)
      );

      showToast("অর্ডারের তথ্য কপি হয়েছে।");
    } catch (error) {
      console.error("Clipboard copy failed:", error);
      showToast("তথ্য কপি করা যায়নি।");
    }
  });
}

// ==========================================
// SYNC CART IF ANOTHER PAGE UPDATES IT
// ==========================================
window.addEventListener("storage", event => {
  if (event.key !== CART_STORAGE_KEY) return;

  cartProducts = readCartFromLocalStorage();
  renderProductCards();
  recalculateTotals();
});

window.addEventListener("sera-cart-updated", () => {
  cartProducts = readCartFromLocalStorage();
  renderProductCards();
  recalculateTotals();
});

// ==========================================
// LOAD FOOTER
// ==========================================
async function loadFooter() {
  const footerContainer = document.getElementById("footer-container");
  if (!footerContainer) return;

  try {
    const response = await fetch("https://seraproduct.com/footer");

    if (response.ok) {
      footerContainer.innerHTML = await response.text();
    }
  } catch (error) {
    console.error("Footer load error:", error);
  }
}
