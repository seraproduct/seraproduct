import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
    getAuth,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendEmailVerification,
    reload,
    signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBRSt2aoSJ-lumYAWGAXE6ncui7__TqJ4E",
  authDomain: "sera-product.firebaseapp.com",
  projectId: "sera-product",
  storageBucket: "sera-product.firebasestorage.app",
  messagingSenderId: "516762224598",
  appId: "1:516762224598:web:b6a571f355a8a4a97c0677",
  measurementId: "G-RLMWH43FXX"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Constants & Redirect URLs
const RESEND_COOLDOWN_SECONDS = 60;
const DASHBOARD_URL = "https://seraproduct.com/reseller/dashboard";
const NEXT_SIGNUP_URL = "https://seraproduct.com/reseller/next-signup";
const FOOTER_URL = "https://seraproduct.com/footer";
const REF_STORAGE_KEY = "sera_ref_code";

// ================================
// Referral Code Auto Detection & Storage Logic
// ================================
function handleReferralCode() {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        let refCode = urlParams.get("ref");

        if (refCode && refCode.trim() !== "") {
            refCode = refCode.trim();
            localStorage.setItem(REF_STORAGE_KEY, refCode);
        }
    } catch (err) {
        // Silent fallback without exposing sensitive environment details
    }
}

handleReferralCode();

// DOM Elements - Auth Form
const authSection = document.getElementById("auth-section");
const form = document.getElementById("signup-form");
const emailInput = document.getElementById("email");
const btn = document.getElementById("submit-btn");
const btnText = btn.querySelector(".btn-text");
const loader = btn.querySelector(".loader");
const togglePassword = document.getElementById("toggle-password");
const passwordInput = document.getElementById("password");
const eyeOpenIcon = document.getElementById("eye-open-icon");
const eyeClosedIcon = document.getElementById("eye-closed-icon");

// DOM Elements - Verification Screen
const verificationSection = document.getElementById("verification-section");
const verificationEmailDisplay = document.getElementById("verification-email-display");
const verificationStatusIndicator = document.getElementById("verification-status-indicator");
const statusDot = document.getElementById("status-dot");
const verificationStatusText = document.getElementById("verification-status-text");
const checkVerificationBtn = document.getElementById("check-verification-btn");
const checkBtnText = checkVerificationBtn.querySelector(".btn-text");
const checkBtnLoader = checkVerificationBtn.querySelector(".loader");
const resendVerificationBtn = document.getElementById("resend-verification-btn");
const resendBtnText = document.getElementById("resend-btn-text");
const resendLoader = document.getElementById("resend-loader");
const cooldownTimerContainer = document.getElementById("cooldown-timer-container");
const cooldownTimerEl = document.getElementById("cooldown-timer");
const changeAccountBtn = document.getElementById("change-account-btn");

// DOM Elements - Modal & Toast
const modal = document.getElementById("custom-modal");
const modalHeader = document.getElementById("modal-header");
const modalTitle = document.getElementById("modal-title");
const modalMessage = document.getElementById("modal-message");
const modalDetailsContainer = document.getElementById("modal-details-container");
const modalDetails = document.getElementById("modal-details");
const closeBtns = document.querySelectorAll(".close-modal, .close-modal-btn");

const toastEl = document.getElementById("toast-notification");
const toastMessageEl = document.getElementById("toast-message");

// Application State
let isSubmittingAuth = false;
let isCheckingVerification = false;
let isSendingVerificationEmail = false;
let isRedirecting = false;
let cooldownIntervalId = null;
let remainingCooldownSeconds = 0;
let autoCheckIntervalId = null;
let autoCheckAttempts = 0;
let lastAutoCheckTimestamp = 0;
let toastTimeoutId = null;

const MAX_AUTO_CHECK_ATTEMPTS = 24; // ~2 minutes max gentle polling when visible
const AUTO_CHECK_INTERVAL_MS = 5000;
const MIN_AUTO_CHECK_GAP_MS = 2500;

// ================================
// Bengali Digit Formatter
// ================================
function toBengaliDigits(num) {
    const banglaDigits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
    return String(num).replace(/\d/g, (digit) => banglaDigits[Number(digit)]);
}

function formatTimerDisplay(seconds) {
    const safeSec = Math.max(0, Number(seconds) || 0);
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    return `${toBengaliDigits(String(mins).padStart(2, "0"))}:${toBengaliDigits(String(secs).padStart(2, "0"))}`;
}

// ================================
// Toast Notification System
// ================================
function showToast(message, type = "info") {
    if (!toastEl || !toastMessageEl) return;

    toastEl.classList.remove("hidden", "success", "error", "info");
    toastEl.classList.add(type);
    toastMessageEl.textContent = message;

    if (toastTimeoutId) {
        clearTimeout(toastTimeoutId);
    }

    toastTimeoutId = setTimeout(() => {
        toastEl.classList.add("hidden");
    }, 4000);
}

// ================================
// Modal Logic
// ================================
function showModal(title, message, isError = false, errorDetails = null) {
    modalTitle.textContent = title;
    modalMessage.textContent = message;

    if (isError && errorDetails) {
        modalDetailsContainer.classList.remove("hidden");
        const formattedDetails =
            typeof errorDetails === "object" && errorDetails !== null
                ? `Code: ${errorDetails.code || "N/A"}\nMessage: ${errorDetails.message || String(errorDetails)}`
                : String(errorDetails);
        modalDetails.textContent = formattedDetails;
        modalHeader.style.backgroundColor = "var(--error-color)";
    } else {
        modalDetailsContainer.classList.add("hidden");
        modalDetails.textContent = "";
        modalHeader.style.backgroundColor = isError ? "var(--error-color)" : "var(--primary-orange)";
    }

    modal.classList.remove("hidden");
}

function closeModal() {
    modal.classList.add("hidden");
}

closeBtns.forEach((closeBtn) => {
    closeBtn.addEventListener("click", closeModal);
});

modal.addEventListener("click", (event) => {
    if (event.target === modal) {
        closeModal();
    }
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) {
        closeModal();
    }
});

// ================================
// Password Show / Hide Toggle
// ================================
togglePassword.addEventListener("click", () => {
    const isPassword = passwordInput.getAttribute("type") === "password";
    const nextType = isPassword ? "text" : "password";
    passwordInput.setAttribute("type", nextType);
    togglePassword.setAttribute("aria-pressed", String(isPassword));
    togglePassword.setAttribute("aria-label", isPassword ? "পাসওয়ার্ড লুকান" : "পাসওয়ার্ড দেখুন");

    if (isPassword) {
        eyeOpenIcon.classList.add("hidden");
        eyeClosedIcon.classList.remove("hidden");
    } else {
        eyeOpenIcon.classList.remove("hidden");
        eyeClosedIcon.classList.add("hidden");
    }
});

// ================================
// Button & Screen State Helpers
// ================================
function setLoading(isLoading) {
    isSubmittingAuth = isLoading;
    btn.disabled = isLoading;
    emailInput.disabled = isLoading;
    passwordInput.disabled = isLoading;
    togglePassword.disabled = isLoading;

    if (isLoading) {
        btnText.textContent = "অপেক্ষা করুন...";
        loader.classList.remove("hidden");
    } else {
        btnText.textContent = "চালিয়ে যান";
        loader.classList.add("hidden");
    }
}

function setCheckVerificationLoading(isLoading) {
    isCheckingVerification = isLoading;
    checkVerificationBtn.disabled = isLoading || isRedirecting;
    changeAccountBtn.disabled = isLoading || isRedirecting;

    if (isLoading) {
        checkBtnText.textContent = "ভেরিফিকেশন যাচাই হচ্ছে...";
        checkBtnLoader.classList.remove("hidden");
    } else {
        checkBtnText.textContent = "মেইল ভেরিফিকেশন করেছি";
        checkBtnLoader.classList.add("hidden");
    }
}

function setVerificationStatusUI(state, text) {
    verificationStatusIndicator.classList.remove("verified", "error");
    statusDot.classList.remove("pending", "verified", "error");

    if (state === "verified") {
        verificationStatusIndicator.classList.add("verified");
        statusDot.classList.add("verified");
    } else if (state === "error") {
        verificationStatusIndicator.classList.add("error");
        statusDot.classList.add("error");
    } else {
        statusDot.classList.add("pending");
    }

    verificationStatusText.textContent = text;
}

// ================================
// 60-Second Resend Cooldown Timer
// ================================
function stopCooldownTimer() {
    if (cooldownIntervalId) {
        clearInterval(cooldownIntervalId);
        cooldownIntervalId = null;
    }
}

function updateResendButtonState() {
    if (remainingCooldownSeconds > 0) {
        resendVerificationBtn.disabled = true;
        cooldownTimerContainer.classList.remove("hidden");
        cooldownTimerEl.textContent = formatTimerDisplay(remainingCooldownSeconds);
        resendBtnText.textContent = `আবার ভেরিফিকেশন মেইল পাঠান (${toBengaliDigits(remainingCooldownSeconds)}s)`;
    } else {
        resendVerificationBtn.disabled = isSendingVerificationEmail || isRedirecting;
        cooldownTimerContainer.classList.add("hidden");
        cooldownTimerEl.textContent = formatTimerDisplay(0);
        resendBtnText.textContent = "আবার ভেরিফিকেশন মেইল পাঠান";
    }
}

function startResendCooldown(seconds = RESEND_COOLDOWN_SECONDS) {
    stopCooldownTimer();
    remainingCooldownSeconds = Math.max(0, Number(seconds) || RESEND_COOLDOWN_SECONDS);
    updateResendButtonState();

    if (remainingCooldownSeconds <= 0) return;

    cooldownIntervalId = setInterval(() => {
        remainingCooldownSeconds -= 1;
        updateResendButtonState();

        if (remainingCooldownSeconds <= 0) {
            stopCooldownTimer();
        }
    }, 1000);
}

// ================================
// Automatic Verification Detection
// ================================
function stopAutoVerificationCheck() {
    if (autoCheckIntervalId) {
        clearInterval(autoCheckIntervalId);
        autoCheckIntervalId = null;
    }
}

function startAutoVerificationPolling() {
    stopAutoVerificationCheck();
    autoCheckAttempts = 0;

    autoCheckIntervalId = setInterval(async () => {
        if (
            document.hidden ||
            verificationSection.classList.contains("hidden") ||
            isCheckingVerification ||
            isSendingVerificationEmail ||
            isRedirecting
        ) {
            return;
        }

        if (autoCheckAttempts >= MAX_AUTO_CHECK_ATTEMPTS) {
            stopAutoVerificationCheck();
            return;
        }

        autoCheckAttempts += 1;
        await verifyCurrentUserStatus({ silent: true, source: "poll" });
    }, AUTO_CHECK_INTERVAL_MS);
}

// ================================
// Firebase Auth Error Mapping (Bangla)
// ================================
function getAuthErrorBanglaMessage(error, fallbackMessage = "একটি সমস্যা হয়েছে। দয়া করে আবার চেষ্টা করুন।") {
    const code = error && error.code ? error.code : "";

    switch (code) {
        case "auth/email-already-in-use":
            return "এই ইমেইল দিয়ে ইতোমধ্যে একাউন্ট আছে। সঠিক পাসওয়ার্ড দিয়ে লগইন করুন।";
        case "auth/weak-password":
            return "পাসওয়ার্ডটি খুব দুর্বল। অন্তত ৬ অক্ষরের পাসওয়ার্ড দিন।";
        case "auth/network-request-failed":
            return "ইন্টারনেট সংযোগ চেক করুন এবং পুনরায় চেষ্টা করুন।";
        case "auth/too-many-requests":
            return "অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।";
        case "auth/invalid-email":
            return "সঠিক ইমেইল ঠিকানা লিখুন।";
        case "auth/user-disabled":
            return "এই একাউন্টটি সাময়িকভাবে নিষ্ক্রিয় করা হয়েছে। সাপোর্টে যোগাযোগ করুন।";
        case "auth/invalid-credential":
        case "auth/wrong-password":
        case "auth/user-not-found":
            return "ইমেইল অথবা পাসওয়ার্ড সঠিক নয়। অনুগ্রহ করে যাচাই করে আবার চেষ্টা করুন।";
        default:
            return fallbackMessage;
    }
}

// ================================
// Send Verification Email Safely
// ================================
async function sendVerificationLinkToUser(user, { showSuccessModal = false, isResend = false } = {}) {
    if (!user) {
        showModal("সেশন পাওয়া যায়নি", "ব্যবহারকারীর তথ্য পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন বা রেজিস্টার করুন।", true);
        return false;
    }

    if (isSendingVerificationEmail) {
        return false;
    }

    isSendingVerificationEmail = true;
    resendVerificationBtn.disabled = true;
    if (isResend) {
        resendLoader.classList.remove("hidden");
        resendBtnText.textContent = "মেইল পাঠানো হচ্ছে...";
    }

    try {
        await sendEmailVerification(user);
        startResendCooldown(RESEND_COOLDOWN_SECONDS);

        if (isResend) {
            showToast("নতুন ভেরিফিকেশন ইমেইল পাঠানো হয়েছে। Inbox ও Spam ফোল্ডার চেক করুন।", "success");
            if (showSuccessModal) {
                showModal(
                    "ভেরিফিকেশন মেইল পাঠানো হয়েছে",
                    `${user.email} ঠিকানায় নতুন Verification Link পাঠানো হয়েছে। আপনার Inbox অথবা Spam/Junk Folder চেক করুন।`,
                    false
                );
            }
        }
        return true;
    } catch (error) {
        const msg =
            error && error.code === "auth/too-many-requests"
                ? "খুব দ্রুত একাধিক ভেরিফিকেশন ইমেইল চাওয়া হয়েছে। অনুগ্রহ করে ৬০ সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।"
                : getAuthErrorBanglaMessage(
                      error,
                      "ভেরিফিকেশন ইমেইল পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।"
                  );

        setVerificationStatusUI("error", "ভেরিফিকেশন মেইল পাঠানো যায়নি");
        showModal("ভেরিফিকেশন মেইল ত্রুটি", msg, true, error);
        showToast(msg, "error");
        updateResendButtonState();
        return false;
    } finally {
        isSendingVerificationEmail = false;
        resendLoader.classList.add("hidden");
        updateResendButtonState();
    }
}

// ================================
// Show Verification Screen
// ================================
function showVerificationScreen(user, { startCooldown = true, statusMessage = null } = {}) {
    if (!user) return;

    authSection.classList.add("hidden");
    verificationSection.classList.remove("hidden");
    verificationEmailDisplay.textContent = user.email || "";

    setVerificationStatusUI(
        "pending",
        statusMessage || "ইমেইল ভেরিফিকেশনের অপেক্ষায় রয়েছে"
    );

    if (startCooldown) {
        startResendCooldown(RESEND_COOLDOWN_SECONDS);
    } else {
        updateResendButtonState();
    }

    startAutoVerificationPolling();
}

function showAuthFormScreen() {
    stopAutoVerificationCheck();
    stopCooldownTimer();
    remainingCooldownSeconds = 0;

    verificationSection.classList.add("hidden");
    authSection.classList.remove("hidden");
    setLoading(false);
    setCheckVerificationLoading(false);
}

// ================================
// Existing Firestore Redirect Logic
// Strictly requires active user & emailVerified === true
// ================================
async function redirectVerifiedReseller(user) {
    if (isRedirecting) return;

    const currentUser = auth.currentUser;
    if (!currentUser || !user || currentUser.uid !== user.uid) {
        showModal("যাচাই ব্যর্থ", "বর্তমান ব্যবহারকারীর সেশন পাওয়া যায়নি। আবার লগইন করুন।", true);
        return;
    }

    await reload(currentUser);

    if (currentUser.emailVerified !== true) {
        showVerificationScreen(currentUser, {
            startCooldown: false,
            statusMessage: "ইমেইল এখনো ভেরিফাই হয়নি"
        });
        return;
    }

    isRedirecting = true;
    checkVerificationBtn.disabled = true;
    resendVerificationBtn.disabled = true;
    changeAccountBtn.disabled = true;

    setVerificationStatusUI("verified", "ইমেইল ভেরিফাই সম্পন্ন হয়েছে। পরবর্তী পেজে নেওয়া হচ্ছে...");
    showToast("ইমেইল সফলভাবে ভেরিফাই হয়েছে!", "success");

    try {
        const docRef = doc(db, "reseller", currentUser.uid);
        const docSnap = await getDoc(docRef);

        if (currentUser.emailVerified !== true) {
            isRedirecting = false;
            showVerificationScreen(currentUser, { startCooldown: false });
            return;
        }

        if (docSnap.exists()) {
            window.location.href = DASHBOARD_URL;
        } else {
            window.location.href = NEXT_SIGNUP_URL;
        }
    } catch (error) {
        isRedirecting = false;
        setCheckVerificationLoading(false);
        updateResendButtonState();
        setVerificationStatusUI("error", "একাউন্ট তথ্য যাচাই করতে সমস্যা হয়েছে");
        showModal(
            "ত্রুটি (Error)",
            getAuthErrorBanglaMessage(error, "রিসেলার প্রোফাইল তথ্য যাচাই করা যায়নি। দয়া করে আবার চেষ্টা করুন।"),
            true,
            error
        );
    }
}

// ================================
// Verify Current User Status via reload()
// ================================
async function verifyCurrentUserStatus({ silent = false, source = "manual" } = {}) {
    const currentUser = auth.currentUser;
    if (!currentUser || isRedirecting) {
        if (!silent) {
            showModal("সেশন পাওয়া যায়নি", "অনুগ্রহ করে প্রথমে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।", true);
            showAuthFormScreen();
        }
        return false;
    }

    if (isCheckingVerification) {
        return false;
    }

    const now = Date.now();
    if (silent && now - lastAutoCheckTimestamp < MIN_AUTO_CHECK_GAP_MS) {
        return false;
    }
    lastAutoCheckTimestamp = now;

    if (!silent) {
        setCheckVerificationLoading(true);
    }

    try {
        await reload(currentUser);

        if (currentUser.emailVerified === true) {
            stopAutoVerificationCheck();
            stopCooldownTimer();
            await redirectVerifiedReseller(currentUser);
            return true;
        }

        if (!silent) {
            setVerificationStatusUI("pending", "ইমেইল এখনো ভেরিফাই হয়নি");
            showModal(
                "ইমেইল ভেরিফাই হয়নি",
                "আপনার ইমেইল এখনো ভেরিফাই হয়নি। অনুগ্রহ করে আপনার ইমেইলে পাঠানো Verification Link-এ ক্লিক করুন।",
                true
            );
        } else if (source === "visibility" || source === "focus") {
            setVerificationStatusUI("pending", "ইমেইল ভেরিফিকেশনের অপেক্ষায় রয়েছে");
        }

        return false;
    } catch (error) {
        if (!silent) {
            setVerificationStatusUI("error", "ভেরিফিকেশন স্ট্যাটাস যাচাই করা যায়নি");
            showModal(
                "ত্রুটি (Error)",
                getAuthErrorBanglaMessage(error, "ভেরিফিকেশন স্ট্যাটাস পরীক্ষা করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"),
                true,
                error
            );
        }
        return false;
    } finally {
        if (!silent) {
            setCheckVerificationLoading(false);
        }
    }
}

// ================================
// Event Listeners - Verification Controls
// ================================
checkVerificationBtn.addEventListener("click", async () => {
    await verifyCurrentUserStatus({ silent: false, source: "manual" });
});

resendVerificationBtn.addEventListener("click", async () => {
    if (remainingCooldownSeconds > 0 || isSendingVerificationEmail || isRedirecting) {
        return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
        showModal("সেশন পাওয়া যায়নি", "অনুগ্রহ করে আবার লগইন করুন।", true);
        showAuthFormScreen();
        return;
    }

    await reload(currentUser).catch(() => {});
    if (currentUser.emailVerified === true) {
        await redirectVerifiedReseller(currentUser);
        return;
    }

    await sendVerificationLinkToUser(currentUser, {
        showSuccessModal: false,
        isResend: true
    });
});

changeAccountBtn.addEventListener("click", async () => {
    if (isCheckingVerification || isSendingVerificationEmail || isRedirecting) return;

    try {
        if (auth.currentUser) {
            await signOut(auth);
        }
    } catch (error) {
        // Ignore signOut error and reset UI cleanly
    }

    showAuthFormScreen();
    passwordInput.value = "";
    emailInput.focus();
});

// Automatic Verification Detection on Tab Visibility & Window Focus
document.addEventListener("visibilitychange", async () => {
    if (!document.hidden && !verificationSection.classList.contains("hidden") && !isRedirecting) {
        await verifyCurrentUserStatus({ silent: true, source: "visibility" });
    }
});

window.addEventListener("focus", async () => {
    if (!verificationSection.classList.contains("hidden") && !isRedirecting) {
        await verifyCurrentUserStatus({ silent: true, source: "focus" });
    }
});

// ================================
// Main Login-First, Signup-Second Form Handler
// ================================
form.addEventListener("submit", async (e) => {
    e.preventDefault();

    if (isSubmittingAuth || isRedirecting) {
        return;
    }

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email || !password) {
        showModal("সতর্কতা", "ইমেইল এবং পাসওয়ার্ড অবশ্যই দিতে হবে।", true);
        return;
    }

    setLoading(true);

    try {
        let userCredential;
        let isNewAccount = false;

        try {
            // Attempt Sign In first
            userCredential = await signInWithEmailAndPassword(auth, email, password);
        } catch (signInError) {
            // If user doesn't exist, Create Account
            if (
                signInError.code === "auth/user-not-found" ||
                signInError.code === "auth/invalid-credential"
            ) {
                try {
                    userCredential = await createUserWithEmailAndPassword(auth, email, password);
                    isNewAccount = true;
                } catch (signUpError) {
                    throw signUpError;
                }
            } else {
                throw signInError;
            }
        }

        const user = userCredential.user;
        await reload(user);

        if (isNewAccount) {
            setLoading(false);
            showVerificationScreen(user, {
                startCooldown: true,
                statusMessage: "নতুন একাউন্ট তৈরি হয়েছে। ইমেইল ভেরিফিকেশন প্রয়োজন।"
            });
            await sendVerificationLinkToUser(user, {
                showSuccessModal: false,
                isResend: false
            });
            return;
        }

        // Existing Account Flow
        if (user.emailVerified === true) {
            await redirectVerifiedReseller(user);
        } else {
            setLoading(false);
            showVerificationScreen(user, {
                startCooldown: false,
                statusMessage: "আপনার একাউন্টের ইমেইল এখনো ভেরিফাই হয়নি।"
            });
            showToast("আপনার ইমেইল যাচাই করা প্রয়োজন। নিচে ভেরিফিকেশন অপশন দেখুন।", "info");
        }
    } catch (error) {
        const errorMsg = getAuthErrorBanglaMessage(error);
        showModal("ত্রুটি (Error)", errorMsg, true, error);
        setLoading(false);
    }
});

// ================================
// Sera Product Footer Loader
// ================================
async function loadFooter() {
    const footerContainer = document.getElementById("footer-container");

    if (!footerContainer) return;

    try {
        const response = await fetch(FOOTER_URL, {
            method: "GET",
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error(`Footer request failed: ${response.status}`);
        }

        const footerHTML = await response.text();

        if (!footerHTML.trim()) {
            throw new Error("Footer content is empty.");
        }

        footerContainer.innerHTML = footerHTML;
    } catch (error) {
        footerContainer.innerHTML = `
            <div style="
                padding:20px;
                text-align:center;
                color:#777;
                font-size:14px;
            ">
                Footer লোড করা যায়নি।
            </div>
        `;
    }
}

loadFooter();
