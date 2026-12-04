import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBITIN70jLaM8XCXhCjYKbg2uhdG6yFOS4",
  authDomain: "taskora-b2b29.firebaseapp.com",
  projectId: "taskora-b2b29",
  storageBucket: "taskora-b2b29.firebasestorage.app",
  messagingSenderId: "376297360134",
  appId: "1:376297360134:web:ba6ab17055df42a8e36c87",
  measurementId: "G-9803M7DPM5"
};

function resolvePopupDb() {
  if (window.tkFirebase && window.tkFirebase.db) return window.tkFirebase.db;
  if (window.db) return window.db;
  const cfg = window.firebaseConfig || firebaseConfig;
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  return getFirestore(app);
}

function showPagePopups(urls) {
  if (!Array.isArray(urls) || !urls.length) return;
  let idx = 0;

  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;z-index:99998;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:16px;";
  overlay.innerHTML = `
    <div style="background:linear-gradient(180deg,#ffffff 0%,#f5f3ff 100%);padding:18px;border-radius:16px;width:92%;max-width:350px;position:relative;border:2px solid #ddd6fe;box-shadow:0 18px 36px rgba(15,23,42,0.35);">
      <span id="tkPagePopupCloseBtn" style="position:absolute;top:10px;right:12px;color:#fff;font-size:20px;font-weight:bold;cursor:pointer;background:linear-gradient(135deg,#f43f5e,#e11d48);width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;z-index:10;box-shadow:0 4px 10px rgba(225,29,72,0.3);">&times;</span>
      <img id="tkPagePopupImg" src="" alt="Notice" style="width:100%;border-radius:10px;display:block;">
    </div>
  `;

  const imgEl = overlay.querySelector("#tkPagePopupImg");
  const closeBtn = overlay.querySelector("#tkPagePopupCloseBtn");

  function renderNext() {
    if (idx >= urls.length) {
      overlay.remove();
      return;
    }
    imgEl.src = urls[idx];
  }

  closeBtn.addEventListener("click", () => {
    idx += 1;
    renderNext();
  });

  document.body.appendChild(overlay);
  renderNext();
}

async function initPagePopups() {
  try {
    const db = resolvePopupDb();
    const rawFile = (window.location.pathname.split("/").pop() || "index.html").toLowerCase() || "index.html";
    const docId = encodeURIComponent(rawFile);

    const snap = await getDoc(doc(db, "page_popups", docId));
    if (!snap.exists()) return;

    const d = snap.data() || {};
    if (d.enabled === false) return;

    if (Array.isArray(d.images) && d.images.length) {
      showPagePopups(d.images);
    }
  } catch (_) {}
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initPagePopups, { once: true });
} else {
  initPagePopups();
}
