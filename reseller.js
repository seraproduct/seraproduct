import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyBRSt2aoSJ-lumYAWGAXE6ncui7__TqJ4E",
    authDomain: "sera-product.firebaseapp.com",
    projectId: "sera-product",
    storageBucket: "sera-product.firebasestorage.app",
    messagingSenderId: "516762224598",
    appId: "1:516762224598:web:b6a571f355a8a4a97c0677",
    measurementId: "G-RLMWH43FXX"
};

const DASHBOARD_URL = "https://seraproduct.com/reseller/dashboard";
const FOOTER_URL = "https://seraproduct.com/footer";

// Initialize Firebase safely without duplicates
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
const auth = getAuth(app);
const db = getFirestore(app);

let hasRedirected = false;
let checkedUid = null;

function hideLoadingScreen() {
    const loadingScreen = document.getElementById("authLoadingScreen");
    if (loadingScreen && !loadingScreen.classList.contains("is-hidden")) {
        loadingScreen.classList.add("is-hidden");
        loadingScreen.setAttribute("aria-hidden", "true");
    }
}

// Safety timeout so loading screen never gets stuck on slow networks
const loadingSafetyTimer = setTimeout(() => {
    hideLoadingScreen();
}, 7000);

// 1. Firebase Auth & Firestore Reseller Document Check
onAuthStateChanged(auth, async (user) => {
    if (hasRedirected) return;

    // Case 1: User is not logged in
    if (!user) {
        checkedUid = null;
        clearTimeout(loadingSafetyTimer);
        hideLoadingScreen();
        return;
    }

    // Prevent duplicate Firestore read for the same UID
    if (checkedUid === user.uid) {
        clearTimeout(loadingSafetyTimer);
        hideLoadingScreen();
        return;
    }
    checkedUid = user.uid;

    try {
        const resellerDocRef = doc(db, "reseller", user.uid);
        const resellerDocSnap = await getDoc(resellerDocRef);

        if (resellerDocSnap.exists()) {
            // Case 3: Logged in and reseller/{uid} document exists -> redirect to dashboard
            hasRedirected = true;
            clearTimeout(loadingSafetyTimer);
            window.location.replace(DASHBOARD_URL);
            return;
        }

        // Case 2: Logged in, but reseller/{uid} document does not exist
        clearTimeout(loadingSafetyTimer);
        hideLoadingScreen();
    } catch (error) {
        console.error("Firestore reseller check error:", error);
        clearTimeout(loadingSafetyTimer);
        hideLoadingScreen();
    }
});

document.addEventListener("DOMContentLoaded", () => {
    // 2. Mobile Drawer Navigation Toggle
    const hamburgerBtn = document.getElementById("hamburgerBtn");
    const mobileNavDrawer = document.getElementById("mobileNavDrawer");

    if (hamburgerBtn && mobileNavDrawer) {
        const closeDrawer = () => {
            mobileNavDrawer.classList.remove("open");
            hamburgerBtn.setAttribute("aria-expanded", "false");
            mobileNavDrawer.setAttribute("aria-hidden", "true");
        };

        hamburgerBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const isOpen = mobileNavDrawer.classList.toggle("open");
            hamburgerBtn.setAttribute("aria-expanded", String(isOpen));
            mobileNavDrawer.setAttribute("aria-hidden", String(!isOpen));
        });

        document.addEventListener("click", (e) => {
            if (!hamburgerBtn.contains(e.target) && !mobileNavDrawer.contains(e.target)) {
                closeDrawer();
            }
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                closeDrawer();
            }
        });
    }

    // 3. Mobile Bottom Navigation Active State
    const currentPath = window.location.pathname.replace(/\/+$/, "").toLowerCase();
    const bottomNavItems = document.querySelectorAll(".sp-mobile-nav .sp-nav-item");

    bottomNavItems.forEach((item) => {
        const page = item.getAttribute("data-page");
        let isActive = false;

        if (page === "home" && (currentPath === "" || currentPath === "/" || currentPath === "/index.html")) {
            isActive = true;
        } else if (page === "reseller" && (currentPath === "/reseller" || currentPath === "/reseller.html")) {
            isActive = true;
        } else if (page === "categories" && (currentPath === "/categories" || currentPath === "/categories.html")) {
            isActive = true;
        } else if (page === "products" && (currentPath === "/all-product" || currentPath === "/all-product.html")) {
            isActive = true;
        }

        if (isActive) {
            item.classList.add("active");
            item.setAttribute("aria-current", "page");
        }
    });

    // 4. FAQ Accordion
    const faqQuestions = document.querySelectorAll(".faq-question");

    faqQuestions.forEach((question) => {
        question.addEventListener("click", () => {
            const currentItem = question.parentElement;
            const isActive = currentItem.classList.contains("active");

            document.querySelectorAll(".faq-item").forEach((item) => {
                item.classList.remove("active");
                const btn = item.querySelector(".faq-question");
                if (btn) btn.setAttribute("aria-expanded", "false");
            });

            if (!isActive) {
                currentItem.classList.add("active");
                question.setAttribute("aria-expanded", "true");
            }
        });
    });

    // 5. Dynamic Footer Fetch
    const footerContainer = document.getElementById("footer-container");

    if (footerContainer) {
        fetch(FOOTER_URL)
            .then((response) => {
                if (!response.ok) {
                    throw new Error(`HTTP error: ${response.status}`);
                }
                return response.text();
            })
            .then((html) => {
                footerContainer.innerHTML = html;
            })
            .catch((error) => {
                console.error("Footer fetch error:", error);
                footerContainer.innerHTML = '<div class="footer-error">ফুটার লোড করা যায়নি। অনুগ্রহ করে পরে আবার চেষ্টা করুন।</div>';
            });
    }
});
