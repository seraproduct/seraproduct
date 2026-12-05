import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
    getFirestore,
    doc,
    getDoc,
    runTransaction,
    collection,
    query,
    where,
    getDocs,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// Firebase Configuration
const firebaseConfig = {
  apiKey: "AIzaSyBRSt2aoSJ-lumYAWGAXE6ncui7__TqJ4E",
  authDomain: "sera-product.firebaseapp.com",
  projectId: "sera-product",
  storageBucket: "sera-product.firebasestorage.app",
  messagingSenderId: "516762224598",
  appId: "1:516762224598:web:b6a571f355a8a4a97c0677",
  measurementId: "G-RLMWH43FXX"
};

// Cloudflare Worker Endpoints
const WORKER_UPLOAD_URL = "https://sera-product-image-upload.support-seraproduct.workers.dev";
// Update this URL if your notification worker is deployed to a custom subdomain/route
const WORKER_NOTIFY_URL = "https://sera-reseller-notifier.support-seraproduct.workers.dev/notify-reseller";

const DASHBOARD_URL = "https://seraproduct.com/reseller/dashboard";
const SIGNUP_REDIRECT_URL = "signup.html";
const TERMS_URL = "https://seraproduct.com/terms";
const PRIVACY_URL = "https://seraproduct.com/privacy-policy";
const FOOTER_URL = "https://seraproduct.com/footer";

// Validation Constants
const BD_PHONE_REGEX = /^01[3-9]\d{8}$/;
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// DOM References
const pageLoader = document.getElementById("page-loader");
const regCard = document.getElementById("registration-card");
const form = document.getElementById("details-form");

const nameInput = document.getElementById("name");
const phoneInput = document.getElementById("phone");
const whatsAppInput = document.getElementById("whatsApp");
const referralInput = document.getElementById("referralCode");
const referralSpinner = document.getElementById("referral-spinner");
const referralStatus = document.getElementById("referral-status");

const nidFrontInput = document.getElementById("nidFront");
const nidBackInput = document.getElementById("nidBack");

const consentCheckbox = document.getElementById("consentCheckbox");
const submitBtn = document.getElementById("submit-details-btn");
const btnText = submitBtn.querySelector(".btn-text");
const btnLoader = document.getElementById("btn-loader");

// Policy Overlay References
const policyOverlay = document.getElementById("policy-overlay");
const policyModalTitle = document.getElementById("policy-modal-title");
const policyLoader = document.getElementById("policy-loader");
const policyError = document.getElementById("policy-error");
const policyExternalLink = document.getElementById("policy-external-link");
const policyIframe = document.getElementById("policy-iframe");
const closePolicyBtn = document.getElementById("close-policy-btn");
const donePolicyBtn = document.getElementById("done-policy-btn");

// Status Modal References
const modal = document.getElementById("custom-modal");
const modalHeader = document.getElementById("modal-header");
const modalTitle = document.getElementById("modal-title");
const modalMessage = document.getElementById("modal-message");
const modalDetailsContainer = document.getElementById("modal-details-container");
const modalDetails = document.getElementById("modal-details");
const progressContainer = document.getElementById("upload-progress-container");
const progressStatusText = document.getElementById("progress-status-text");
const modalOkBtn = document.getElementById("modal-ok-btn");
const modalXBtn = document.getElementById("modal-x-btn");
const modalRetryBtn = document.getElementById("modal-retry-btn");

// Application State
let currentUser = null;
let isSubmitting = false;
let latestReferralRequestId = 0;
let validatedReferralData = null; // { refferalCode, refferalUserId } | null
let selectedFiles = {
    front: null,
    back: null
};
let objectUrls = {
    front: null,
    back: null
};
let modalCloseLocked = false;
let onModalCloseCallback = null;

// ============================================================================
// MODAL SYSTEM
// ============================================================================
function showModal({
    title,
    message,
    type = "info", // "info" | "success" | "error"
    errorDetails = null,
    showProgress = false,
    progressText = "ছবি আপলোড হচ্ছে...",
    lockClose = false,
    retryHandler = null,
    onClose = null
}) {
    modalTitle.textContent = title;
    modalMessage.textContent = message;
    modalCloseLocked = lockClose;
    onModalCloseCallback = onClose;

    modalHeader.classList.remove("is-error", "is-success");
    if (type === "error") {
        modalHeader.classList.add("is-error");
    } else if (type === "success") {
        modalHeader.classList.add("is-success");
    }

    if (showProgress) {
        progressStatusText.textContent = progressText;
        progressContainer.classList.remove("hidden");
    } else {
        progressContainer.classList.add("hidden");
    }

    if (errorDetails) {
        modalDetailsContainer.classList.remove("hidden");
        modalDetails.textContent =
            typeof errorDetails === "string"
                ? errorDetails
                : errorDetails.message || JSON.stringify(errorDetails, null, 2);
    } else {
        modalDetailsContainer.classList.add("hidden");
        modalDetails.textContent = "";
    }

    if (typeof retryHandler === "function") {
        modalRetryBtn.classList.remove("hidden");
        modalRetryBtn.onclick = () => {
            closeModal(false);
            retryHandler();
        };
    } else {
        modalRetryBtn.classList.add("hidden");
        modalRetryBtn.onclick = null;
    }

    modalOkBtn.disabled = lockClose;
    modalXBtn.disabled = lockClose;
    modal.classList.remove("hidden");
}

function closeModal(triggerCallback = true) {
    if (modalCloseLocked) return;
    modal.classList.add("hidden");
    if (triggerCallback && typeof onModalCloseCallback === "function") {
        const cb = onModalCloseCallback;
        onModalCloseCallback = null;
        cb();
    }
}

modalOkBtn.addEventListener("click", () => closeModal(true));
modalXBtn.addEventListener("click", () => closeModal(true));

// ============================================================================
// POLICY OVERLAY (TERMS & PRIVACY POLICY)
// ============================================================================
let iframeTimeoutId = null;

function openPolicyOverlay(policyType) {
    const isTerms = policyType === "terms";
    const targetUrl = isTerms ? TERMS_URL : PRIVACY_URL;
    policyModalTitle.textContent = isTerms ? "প্লাটফর্মের নীতিমালা" : "প্রাইভেসি পলিসি";
    policyExternalLink.href = targetUrl;

    policyError.classList.add("hidden");
    policyIframe.classList.add("hidden");
    policyLoader.classList.remove("hidden");
    policyOverlay.classList.remove("hidden");
    document.body.style.overflow = "hidden";

    clearTimeout(iframeTimeoutId);
    iframeTimeoutId = setTimeout(() => {
        if (!policyLoader.classList.contains("hidden")) {
            policyLoader.classList.add("hidden");
            policyError.classList.remove("hidden");
        }
    }, 12000);

    policyIframe.onload = () => {
        clearTimeout(iframeTimeoutId);
        policyLoader.classList.add("hidden");
        policyError.classList.add("hidden");
        policyIframe.classList.remove("hidden");
    };

    policyIframe.onerror = () => {
        clearTimeout(iframeTimeoutId);
        policyLoader.classList.add("hidden");
        policyIframe.classList.add("hidden");
        policyError.classList.remove("hidden");
    };

    policyIframe.src = targetUrl;
}

function closePolicyOverlay() {
    clearTimeout(iframeTimeoutId);
    policyOverlay.classList.add("hidden");
    policyIframe.src = "about:blank";
    document.body.style.overflow = "";
}

document.querySelectorAll(".policy-link").forEach((button) => {
    button.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation(); // Prevent label click from toggling checkbox
        const policyType = button.getAttribute("data-policy");
        openPolicyOverlay(policyType);
    });
});

closePolicyBtn.addEventListener("click", closePolicyOverlay);
donePolicyBtn.addEventListener("click", closePolicyOverlay);
policyOverlay.addEventListener("click", (e) => {
    if (e.target === policyOverlay) {
        closePolicyOverlay();
    }
});

// ============================================================================
// FIELD VALIDATION HELPERS
// ============================================================================
function setFieldError(inputEl, errorElId, message) {
    const errorEl = document.getElementById(errorElId);
    if (message) {
        if (inputEl) inputEl.classList.add("input-invalid");
        if (errorEl) errorEl.textContent = message;
        return false;
    } else {
        if (inputEl) inputEl.classList.remove("input-invalid");
        if (errorEl) errorEl.textContent = "";
        return true;
    }
}

function validateName() {
    const val = nameInput.value.trim();
    if (!val) {
        return setFieldError(nameInput, "error-name", "আপনার পুরো নাম লিখুন।");
    }
    if (val.length < 3) {
        return setFieldError(nameInput, "error-name", "নাম কমপক্ষে ৩ অক্ষরের হতে হবে।");
    }
    return setFieldError(nameInput, "error-name", "");
}

function validatePhone(inputEl, errorElId, labelText) {
    const val = inputEl.value.trim();
    if (!val) {
        return setFieldError(inputEl, errorElId, `${labelText} প্রদান করুন।`);
    }
    if (!BD_PHONE_REGEX.test(val)) {
        return setFieldError(inputEl, errorElId, "সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নাম্বার দিন (যেমন: 01712345678)।");
    }
    return setFieldError(inputEl, errorElId, "");
}

function validateConsent() {
    if (!consentCheckbox.checked) {
        return setFieldError(null, "error-consent", "একাউন্ট তৈরি করতে নীতিমালা ও প্রাইভেসি পলিসিতে সম্মতি দিন।");
    }
    return setFieldError(null, "error-consent", "");
}

function updateSubmitButtonState() {
    submitBtn.disabled = !consentCheckbox.checked || isSubmitting;
}

consentCheckbox.addEventListener("change", () => {
    validateConsent();
    updateSubmitButtonState();
});

nameInput.addEventListener("blur", validateName);
phoneInput.addEventListener("blur", () => validatePhone(phoneInput, "error-phone", "মোবাইল নাম্বার"));
whatsAppInput.addEventListener("blur", () => validatePhone(whatsAppInput, "error-whatsApp", "হোয়াটসঅ্যাপ নাম্বার"));

// Restrict phone inputs to digits only
[phoneInput, whatsAppInput].forEach((input) => {
    input.addEventListener("input", () => {
        input.value = input.value.replace(/\D/g, "").slice(0, 11);
    });
});

// ============================================================================
// REFERRAL CODE VALIDATION (RACE-CONDITION SAFE)
// ============================================================================
async function verifyReferralCode(rawCode) {
    const code = rawCode.trim();
    const requestId = ++latestReferralRequestId;

    if (!code) {
        validatedReferralData = null;
        referralSpinner.classList.add("hidden");
        referralStatus.textContent = "";
        referralStatus.className = "ref-status";
        return { valid: true, data: null };
    }

    referralSpinner.classList.remove("hidden");
    referralStatus.textContent = "রেফারেল কোড যাচাই করা হচ্ছে...";
    referralStatus.className = "ref-status";

    try {
        const q = query(collection(db, "referral_code"), where("code", "==", code));
        const snapshot = await getDocs(q);

        // Ignore stale async responses
        if (requestId !== latestReferralRequestId) {
            return { stale: true };
        }

        referralSpinner.classList.add("hidden");

        if (!snapshot.empty) {
            const docData = snapshot.docs[0].data();
            const matchedUid = typeof docData.uid === "string" ? docData.uid.trim() : "";

            if (matchedUid && currentUser && matchedUid === currentUser.uid) {
                validatedReferralData = null;
                referralStatus.textContent = "নিজের রেফারেল কোড ব্যবহার করা যাবে না।";
                referralStatus.className = "ref-status invalid";
                return { valid: false, data: null };
            }

            if (matchedUid) {
                validatedReferralData = {
                    refferalCode: code,
                    refferalUserId: matchedUid
                };
                referralStatus.textContent = "রেফারেল কোড সফলভাবে যাচাই করা হয়েছে।";
                referralStatus.className = "ref-status valid";
                return { valid: true, data: validatedReferralData };
            }
        }

        validatedReferralData = null;
        referralStatus.textContent = "প্রদত্ত রেফারেল কোডটি সঠিক নয়।";
        referralStatus.className = "ref-status invalid";
        return { valid: false, data: null };
    } catch (error) {
        if (requestId !== latestReferralRequestId) {
            return { stale: true };
        }
        referralSpinner.classList.add("hidden");
        validatedReferralData = null;
        referralStatus.textContent = "রেফারেল কোড যাচাই করা সম্ভব হয়নি।";
        referralStatus.className = "ref-status invalid";
        console.error("Referral validation error:", error);
        return { valid: false, data: null };
    }
}

let referralDebounceTimer = null;
referralInput.addEventListener("input", (e) => {
    clearTimeout(referralDebounceTimer);
    validatedReferralData = null;
    const value = e.target.value;
    referralDebounceTimer = setTimeout(() => {
        verifyReferralCode(value);
    }, 450);
});

// ============================================================================
// NID FILE HANDLING, MIME VERIFICATION & PREVIEW
// ============================================================================
function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Inspect magic bytes to verify genuine image MIME type
async function verifyImageSignature(file) {
    const buffer = await file.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // JPEG: FF D8 FF
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    const isPng =
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;
    // WebP: RIFF....WEBP
    const isWebp =
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50;

    return isJpeg || isPng || isWebp;
}

function setupNidUploader(side) {
    const isFront = side === "front";
    const fileInput = isFront ? nidFrontInput : nidBackInput;
    const dropzone = document.getElementById(`dropzone-${side}`);
    const placeholder = document.getElementById(`placeholder-${side}`);
    const previewContainer = document.getElementById(`preview-container-${side}`);
    const previewImg = document.getElementById(`preview-img-${side}`);
    const fileNameEl = document.getElementById(`file-name-${side}`);
    const fileSizeEl = document.getElementById(`file-size-${side}`);
    const replaceBtn = document.getElementById(`replace-${side}`);
    const removeBtn = document.getElementById(`remove-${side}`);
    const errorElId = isFront ? "error-nidFront" : "error-nidBack";

    function clearSelection(showRequiredError = false) {
        selectedFiles[side] = null;
        fileInput.value = "";
        if (objectUrls[side]) {
            URL.revokeObjectURL(objectUrls[side]);
            objectUrls[side] = null;
        }
        previewImg.src = "";
        previewContainer.classList.add("hidden");
        placeholder.classList.remove("hidden");

        if (showRequiredError) {
            dropzone.classList.add("has-error");
            setFieldError(null, errorElId, "NID কার্ডের ছবি আপলোড করা আবশ্যক।");
        } else {
            dropzone.classList.remove("has-error");
            setFieldError(null, errorElId, "");
        }
    }

    async function handleFileSelect(file) {
        if (!file) return;

        if (!ALLOWED_MIME_TYPES.includes(file.type)) {
            clearSelection(false);
            dropzone.classList.add("has-error");
            setFieldError(null, errorElId, "শুধুমাত্র JPG, PNG অথবা WebP ফরম্যাটের ছবি গ্রহণযোগ্য।");
            return;
        }

        if (file.size > MAX_FILE_SIZE_BYTES) {
            clearSelection(false);
            dropzone.classList.add("has-error");
            setFieldError(null, errorElId, "ছবির সাইজ ৫ মেগাবাইটের কম হতে হবে।");
            return;
        }

        const validSignature = await verifyImageSignature(file);
        if (!validSignature) {
            clearSelection(false);
            dropzone.classList.add("has-error");
            setFieldError(null, errorElId, "ফাইলটি সঠিক ইমেজ ফরম্যাটে নেই। অন্য ছবি নির্বাচন করুন।");
            return;
        }

        if (objectUrls[side]) {
            URL.revokeObjectURL(objectUrls[side]);
        }

        selectedFiles[side] = file;
        objectUrls[side] = URL.createObjectURL(file);

        previewImg.src = objectUrls[side];
        fileNameEl.textContent = file.name;
        fileSizeEl.textContent = formatBytes(file.size);

        placeholder.classList.add("hidden");
        previewContainer.classList.remove("hidden");
        dropzone.classList.remove("has-error");
        setFieldError(null, errorElId, "");
    }

    placeholder.addEventListener("click", () => fileInput.click());
    replaceBtn.addEventListener("click", () => fileInput.click());
    removeBtn.addEventListener("click", () => clearSelection(true));

    fileInput.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
            handleFileSelect(file);
        }
    });

    return {
        validate: () => {
            if (!selectedFiles[side]) {
                dropzone.classList.add("has-error");
                setFieldError(null, errorElId, "NID কার্ডের ছবি নির্বাচন করুন।");
                return false;
            }
            dropzone.classList.remove("has-error");
            setFieldError(null, errorElId, "");
            return true;
        }
    };
}

const frontUploader = setupNidUploader("front");
const backUploader = setupNidUploader("back");

// ============================================================================
// AUTHENTICATION GUARD & DUPLICATE REGISTRATION PREVENTION
// ============================================================================
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.replace(SIGNUP_REDIRECT_URL);
        return;
    }

    currentUser = user;

    try {
        const resellerRef = doc(db, "reseller", user.uid);
        const resellerSnap = await getDoc(resellerRef);

        if (resellerSnap.exists()) {
            window.location.replace(DASHBOARD_URL);
            return;
        }

        pageLoader.classList.add("hidden");
        regCard.classList.remove("hidden");

        // Auto-populate referral code from localStorage if available
        const savedRefCode = localStorage.getItem("sera_ref_code");
        if (savedRefCode && savedRefCode.trim()) {
            const trimmed = savedRefCode.trim();
            referralInput.value = trimmed;
            await verifyReferralCode(trimmed);
        }
    } catch (error) {
        console.error("Auth/Profile check error:", error);
        pageLoader.classList.add("hidden");
        showModal({
            title: "সংযোগ ত্রুটি",
            message: "আপনার একাউন্টের তথ্য যাচাই করতে সমস্যা হয়েছে। অনুগ্রহ করে পেজটি রিফ্রেশ করুন।",
            type: "error",
            errorDetails: error
        });
    }
});

// ============================================================================
// CLOUDFLARE R2 IMAGE UPLOAD
// ============================================================================
async function uploadImageToWorker(fileObj) {
    const formData = new FormData();
    formData.append("image", fileObj);

    const response = await fetch(WORKER_UPLOAD_URL, {
        method: "POST",
        body: formData
    });

    if (!response.ok) {
        throw new Error(`Image upload failed with HTTP ${response.status}`);
    }

    const result = await response.json();
    if (!result || result.success !== true || typeof result.url !== "string" || !result.url.startsWith("https://")) {
        throw new Error(result?.error || "Invalid response from image upload server.");
    }

    return result.url;
}

// ============================================================================
// TELEGRAM NOTIFICATION TRIGGER (DECOUPLED FROM REGISTRATION)
// ============================================================================
async function triggerTelegramNotification(user) {
    const idToken = await user.getIdToken(true);
    const response = await fetch(WORKER_NOTIFY_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${idToken}`
        },
        body: JSON.stringify({
            uid: user.uid
        })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
        throw new Error(data.error || `Notification failed (HTTP ${response.status})`);
    }
    return data;
}

// ============================================================================
// FORM SUBMISSION FLOW
// ============================================================================
function setSubmittingState(submitting) {
    isSubmitting = submitting;
    if (submitting) {
        btnText.textContent = "একাউন্ট তৈরি হচ্ছে...";
        btnLoader.classList.remove("hidden");
    } else {
        btnText.textContent = "একাউন্ট তৈরি করুন";
        btnLoader.classList.add("hidden");
    }
    updateSubmitButtonState();
}

form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSubmitting || !currentUser) return;

    // 1. Validate all client fields before touching network/uploads
    const isNameValid = validateName();
    const isPhoneValid = validatePhone(phoneInput, "error-phone", "মোবাইল নাম্বার");
    const isWhatsAppValid = validatePhone(whatsAppInput, "error-whatsApp", "হোয়াটসঅ্যাপ নাম্বার");
    const isFrontValid = frontUploader.validate();
    const isBackValid = backUploader.validate();
    const isConsentValid = validateConsent();

    if (!isNameValid || !isPhoneValid || !isWhatsAppValid || !isFrontValid || !isBackValid || !isConsentValid) {
        showModal({
            title: "তথ্য অসম্পূর্ণ",
            message: "অনুগ্রহ করে লাল চিহ্নিত ঘরগুলো সঠিকভাবে পূরণ করুন।",
            type: "error"
        });
        return;
    }

    setSubmittingState(true);

    try {
        // 2. Re-verify referral code immediately before upload/submission
        const rawRefCode = referralInput.value.trim();
        let finalReferralData = null;

        if (rawRefCode) {
            const refCheck = await verifyReferralCode(rawRefCode);
            if (!refCheck.valid) {
                setSubmittingState(false);
                showModal({
                    title: "রেফারেল কোড ত্রুটি",
                    message: "প্রদত্ত রেফারেল কোডটি সঠিক নয়। কোডটি সংশোধন করুন অথবা খালি রেখে সাবমিট করুন।",
                    type: "error"
                });
                return;
            }
            finalReferralData = refCheck.data;
        }

        // 3. Upload both NID images to Cloudflare R2
        showModal({
            title: "অপেক্ষা করুন",
            message: "আপনার NID কার্ডের ছবি আপলোড করা হচ্ছে...",
            type: "info",
            showProgress: true,
            progressText: "NID ছবি আপলোড হচ্ছে...",
            lockClose: true
        });

        const [frontUrl, backUrl] = await Promise.all([
            uploadImageToWorker(selectedFiles.front),
            uploadImageToWorker(selectedFiles.back)
        ]);

        // 4. Atomically create reseller document in Firestore via transaction
        progressStatusText.textContent = "রিসেলার একাউন্ট সংরক্ষণ করা হচ্ছে...";

        const name = nameInput.value.trim();
        const phone = phoneInput.value.trim();
        const whatsApp = whatsAppInput.value.trim();
        const resellerRef = doc(db, "reseller", currentUser.uid);

        const resellerPayload = {
            name,
            email: currentUser.email || "",
            phone,
            whatsApp,
            active: false,
            verified: false,
            nidFront: frontUrl,
            nidBack: backUrl,
            uid: currentUser.uid,
            createdAt: serverTimestamp(),
            balance: 0,
            termsAccepted: true,
            privacyPolicyAccepted: true,
            consentAcceptedAt: serverTimestamp()
        };

        if (finalReferralData && finalReferralData.refferalCode && finalReferralData.refferalUserId) {
            resellerPayload.refferalCode = finalReferralData.refferalCode;
            resellerPayload.refferalUserId = finalReferralData.refferalUserId;
        }

        await runTransaction(db, async (transaction) => {
            const existingDoc = await transaction.get(resellerRef);
            if (existingDoc.exists()) {
                throw new Error("ACCOUNT_ALREADY_EXISTS");
            }
            transaction.set(resellerRef, resellerPayload);
        });

        // Clear stored referral code only after confirmed account creation
        localStorage.removeItem("sera_ref_code");

        // 5. Send Telegram notification separately (non-destructive if it fails)
        progressStatusText.textContent = "ভেরিফিকেশন নোটিফিকেশন পাঠানো হচ্ছে...";

        try {
            await triggerTelegramNotification(currentUser);

            setSubmittingState(false);
            showModal({
                title: "অভিনন্দন!",
                message: "আপনার রিসেলার একাউন্ট সফলভাবে তৈরি হয়েছে। ড্যাশবোর্ডে নিয়ে যাওয়া হচ্ছে...",
                type: "success",
                showProgress: false,
                lockClose: true
            });

            setTimeout(() => {
                window.location.replace(DASHBOARD_URL);
            }, 1800);
        } catch (notifyError) {
            console.error("Telegram notification error:", notifyError);
            setSubmittingState(false);

            const handleRetryNotification = async () => {
                showModal({
                    title: "অপেক্ষা করুন",
                    message: "নোটিফিকেশন পুনরায় পাঠানো হচ্ছে...",
                    type: "info",
                    showProgress: true,
                    progressText: "নোটিফিকেশন পাঠানো হচ্ছে...",
                    lockClose: true
                });

                try {
                    await triggerTelegramNotification(currentUser);
                    showModal({
                        title: "সফল হয়েছে",
                        message: "নোটিফিকেশন সফলভাবে পাঠানো হয়েছে। ড্যাশবোর্ডে নিয়ে যাওয়া হচ্ছে...",
                        type: "success",
                        lockClose: true
                    });
                    setTimeout(() => {
                        window.location.replace(DASHBOARD_URL);
                    }, 1500);
                } catch (retryErr) {
                    showModal({
                        title: "একাউন্ট তৈরি হয়েছে",
                        message: "আপনার একাউন্ট তৈরি হয়েছে, তবে অ্যাডমিন নোটিফিকেশন পাঠানো সম্ভব হয়নি। আপনি পুনরায় চেষ্টা করতে পারেন অথবা ড্যাশবোর্ডে যেতে পারেন।",
                        type: "error",
                        errorDetails: retryErr,
                        lockClose: false,
                        retryHandler: handleRetryNotification,
                        onClose: () => window.location.replace(DASHBOARD_URL)
                    });
                }
            };

            showModal({
                title: "একাউন্ট তৈরি হয়েছে",
                message: "আপনার রিসেলার একাউন্ট সফলভাবে তৈরি হয়েছে, তবে নোটিফিকেশন পাঠানো সাময়িকভাবে ব্যর্থ হয়েছে। আপনি পুনরায় চেষ্টা করতে পারেন অথবা ড্যাশবোর্ডে যেতে পারেন।",
                type: "error",
                errorDetails: notifyError,
                lockClose: false,
                retryHandler: handleRetryNotification,
                onClose: () => window.location.replace(DASHBOARD_URL)
            });
        }
    } catch (error) {
        console.error("Registration error:", error);
        setSubmittingState(false);

        if (error && error.message === "ACCOUNT_ALREADY_EXISTS") {
            showModal({
                title: "একাউন্ট বিদ্যমান",
                message: "আপনার একাউন্ট ইতোমধ্যে তৈরি করা হয়েছে। ড্যাশবোর্ডে নিয়ে যাওয়া হচ্ছে...",
                type: "info",
                lockClose: true
            });
            setTimeout(() => {
                window.location.replace(DASHBOARD_URL);
            }, 1500);
            return;
        }

        showModal({
            title: "নিবন্ধন ব্যর্থ হয়েছে",
            message: "তথ্য সংরক্ষণ বা ছবি আপলোড করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।",
            type: "error",
            errorDetails: error,
            lockClose: false
        });
    }
});

// ============================================================================
// DYNAMIC FOOTER LOADER
// ============================================================================
async function loadFooter() {
    const footerContainer = document.getElementById("footer-container");
    if (!footerContainer) return;

    try {
        const response = await fetch(FOOTER_URL, {
            method: "GET",
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error(`Footer HTTP ${response.status}`);
        }

        const footerHTML = await response.text();
        if (!footerHTML.trim()) {
            throw new Error("Empty footer response");
        }

        footerContainer.innerHTML = footerHTML;
    } catch (error) {
        console.error("Footer loading error:", error);
        footerContainer.innerHTML = `
            <footer class="footer-fallback">
                &copy; ${new Date().getFullYear()} Sera Product. সর্বস্বত্ব সংরক্ষিত।
            </footer>
        `;
    }
}

loadFooter();
