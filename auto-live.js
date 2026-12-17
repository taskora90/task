(function () {
  if (window.__taskoraAutoLiveLoaded) return;
  window.__taskoraAutoLiveLoaded = true;

  const LIVE_DOC_COL = "siteStatus";
  const LIVE_DOC_ID = "adminLive";
  const PRIVATE_COMMENTS_COL = "livePrivateComments";

  let lastVoiceSeq = -1;
  let lastLive2Seq = -1;
  let lastSpokenText = "";
  let lastSpokenGender = "female";
  let uiMounted = false;
  let audioUnlocked = false;

  function speakNow(text, gender = "female") {
    const clean = String(text || "").trim();
    if (!clean) return;

    lastSpokenText = clean;
    lastSpokenGender = gender === "male" ? "male" : "female";

    if (!("speechSynthesis" in window)) return;

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices() || [];
      const bnVoices = voices.filter((v) => /bn|bd/i.test(v.lang));
      const pool = bnVoices.length ? bnVoices : voices;

      const picked =
        pool.find((v) =>
          lastSpokenGender === "male"
            ? /male|david|ravi|prabhat|rishikesh/i.test(v.name)
            : /female|zira|heera|aria|samantha|google.*female/i.test(v.name)
        ) || pool[0];

      if (picked) {
        utter.voice = picked;
        utter.lang = picked.lang;
      } else {
        utter.lang = "bn-BD";
      }

      if (lastSpokenGender === "male") {
        utter.pitch = 0.68;
        utter.rate = 0.92;
      } else {
        utter.pitch = 1.24;
        utter.rate = 0.96;
      }

      utter.volume = 1.0;

      setTimeout(() => {
        try {
          window.speechSynthesis.speak(utter);
        } catch (_) {}
      }, 50);
    } catch (_) {}
  }

  function unlockAudioWithTest() {
    audioUnlocked = true;
    const btn = document.getElementById("tkAlAudioBtn");
    if (btn) btn.textContent = "🔊 অডিও সক্রিয়";

    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch (_) {}
    }

    speakNow(lastSpokenText || "অডিও সক্রিয় হয়েছে", lastSpokenGender);
  }

  function getUserProfile() {
    const u =
      window.loggedInUser ||
      window.currentUser ||
      window.tkUser ||
      {};
    let saved = {};
    try {
      saved =
        JSON.parse(localStorage.getItem("taskoraUser") || "null") ||
        JSON.parse(localStorage.getItem("userProfile") || "null") ||
        {};
    } catch (_) {}

    const name =
      u.name ||
      u.userName ||
      u.fullName ||
      saved.name ||
      saved.userName ||
      "User";
    const phone =
      u.phone ||
      u.userPhone ||
      u.phoneNumber ||
      u.mobile ||
      saved.phone ||
      saved.userPhone ||
      saved.phoneNumber ||
      "";

    return {
      name: String(name || "User").trim(),
      phone: String(phone || "").trim()
    };
  }

  function ensurePopupUI(onSubmitComment) {
    if (uiMounted) return;
    uiMounted = true;

    const style = document.createElement("style");
    style.textContent = `
      #tkAutoLiveBox {
        position: fixed;
        bottom: 14px;
        left: 14px;
        right: 14px;
        max-width: 440px;
        margin: 0 auto;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid rgba(255,255,255,0.16);
        border-top: 4px solid #e11d48;
        border-radius: 16px;
        padding: 14px;
        box-shadow: 0 18px 38px rgba(2, 6, 23, 0.55);
        z-index: 99999;
        display: none;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      }
      #tkAutoLiveBox.show { display: block; }
      .tk-al-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 8px;
      }
      .tk-al-badge {
        font-size: 11.5px;
        font-weight: 800;
        padding: 3px 10px;
        border-radius: 999px;
        background: #e11d48;
        color: #fff;
      }
      .tk-al-badge.pre {
        background: #f59e0b;
        color: #0f172a;
      }
      .tk-al-audio-btn {
        background: #10b981;
        color: #fff;
        border: none;
        border-radius: 8px;
        padding: 5px 10px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .tk-al-msg {
        font-size: 13px;
        line-height: 1.5;
        color: #e2e8f0;
        margin-bottom: 8px;
      }
      .tk-al-live2 {
        font-size: 12px;
        background: rgba(14, 165, 233, 0.16);
        border: 1px solid rgba(56, 189, 248, 0.35);
        color: #bae6fd;
        padding: 7px 10px;
        border-radius: 10px;
        margin-bottom: 8px;
        display: none;
      }
      .tk-al-comment-wrap {
        display: flex;
        gap: 6px;
        margin-top: 6px;
      }
      .tk-al-comment-input {
        flex: 1;
        padding: 8px 10px;
        border-radius: 9px;
        border: 1px solid #334155;
        background: #1e293b;
        color: #fff;
        font-size: 12.5px;
        outline: none;
      }
      .tk-al-comment-btn {
        background: #4f46e5;
        color: #fff;
        border: none;
        border-radius: 9px;
        padding: 8px 12px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
      }
      .tk-al-status-note {
        font-size: 11.5px;
        color: #86efac;
        margin-top: 5px;
        min-height: 16px;
      }
    `;
    document.head.appendChild(style);

    const box = document.createElement("div");
    box.id = "tkAutoLiveBox";
    box.innerHTML = `
      <div class="tk-al-top">
        <span id="tkAlBadge" class="tk-al-badge">LIVE</span>
        <button type="button" id="tkAlAudioBtn" class="tk-al-audio-btn">🔊 কথা শুনতে ট্যাপ করুন</button>
      </div>
      <div id="tkAlMsg" class="tk-al-msg">লাইভ সম্প্রচার চলছে...</div>
      <div id="tkAlLive2Box" class="tk-al-live2"></div>
      <div id="tkAlCommentArea">
        <div class="tk-al-comment-wrap">
          <input type="text" id="tkAlCommentInput" class="tk-al-comment-input" placeholder="অ্যাডমিনকে প্রাইভেট কমেন্ট লিখুন..." />
          <button type="button" id="tkAlCommentSend" class="tk-al-comment-btn">পাঠান</button>
        </div>
        <div id="tkAlCommentNote" class="tk-al-status-note"></div>
      </div>
    `;
    document.body.appendChild(box);

    document.getElementById("tkAlAudioBtn").addEventListener("click", unlockAudioWithTest);

    const sendBtn = document.getElementById("tkAlCommentSend");
    const inp = document.getElementById("tkAlCommentInput");
    const submitHandler = async () => {
      const txt = inp.value.trim();
      if (!txt) return;
      sendBtn.disabled = true;
      await onSubmitComment(txt, (noteText, isErr) => {
        const note = document.getElementById("tkAlCommentNote");
        note.style.color = isErr ? "#fca5a5" : "#86efac";
        note.textContent = noteText;
      });
      inp.value = "";
      sendBtn.disabled = false;
    };

    sendBtn.addEventListener("click", submitHandler);
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submitHandler();
    });
  }

  function handleLiveData(data, onSubmitComment) {
    ensurePopupUI(onSubmitComment);
    const box = document.getElementById("tkAutoLiveBox");
    const badge = document.getElementById("tkAlBadge");
    const msgEl = document.getElementById("tkAlMsg");
    const live2Box = document.getElementById("tkAlLive2Box");
    const commentArea = document.getElementById("tkAlCommentArea");

    const isLive = Boolean(data && data.isLive);
    const countdown = Number((data && data.countdown) || 0);
    const preMsg = (data && data.preLiveMessage) || "কিছুক্ষণের মধ্যেই লাইভ শুরু হচ্ছে...";
    const voiceText = (data && data.voiceText) || "";
    const voiceGender = (data && data.voiceGender) || "female";
    const voiceSeq = Number((data && data.voiceSeq) || 0);
    const live2Active = Boolean(data && data.live2Active);
    const live2Text = (data && data.live2Text) || "";
    const live2Gender = (data && data.live2Gender) || "male";
    const live2Seq = Number((data && data.live2Seq) || 0);
    const commentsEnabled = data ? data.commentsEnabled !== false : true;

    if (!isLive && countdown <= 0) {
      box.classList.remove("show");
      return;
    }

    box.classList.add("show");

    if (!isLive && countdown > 0) {
      badge.textContent = `শুরু হতে ${countdown}s`;
      badge.className = "tk-al-badge pre";
      msgEl.textContent = preMsg;
    } else {
      badge.textContent = "LIVE";
      badge.className = "tk-al-badge";
      msgEl.textContent = voiceText || "অ্যাডমিন লাইভে আছেন।";
    }

    if (live2Active) {
      live2Box.style.display = "block";
      live2Box.textContent = "🎙️ Live 2 কানেক্টেড" + (live2Text ? `: ${live2Text}` : "");
    } else {
      live2Box.style.display = "none";
    }

    commentArea.style.display = commentsEnabled ? "block" : "none";

    if (voiceText && voiceSeq !== lastVoiceSeq) {
      lastVoiceSeq = voiceSeq;
      lastSpokenText = voiceText;
      lastSpokenGender = voiceGender;
      if (audioUnlocked || isLive) speakNow(voiceText, voiceGender);
    }

    if (live2Active && live2Text && live2Seq !== lastLive2Seq) {
      lastLive2Seq = live2Seq;
      lastSpokenText = live2Text;
      lastSpokenGender = live2Gender;
      if (audioUnlocked || isLive) speakNow(live2Text, live2Gender);
    }
  }

  async function initAutoLive() {
    try {
      const mod = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js");
      const { initializeApp, getApps } = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js");

      const app =
        getApps().length
          ? getApps()[0]
          : window.tkFirebase?.app ||
            initializeApp(
              window.firebaseConfig || {
                apiKey: "AIzaSyBITIN70jLaM8XCXhCjYKbg2uhdG6yFOS4",
                authDomain: "taskora-b2b29.firebaseapp.com",
                projectId: "taskora-b2b29",
                storageBucket: "taskora-b2b29.firebasestorage.app",
                messagingSenderId: "376297360134",
                appId: "1:376297360134:web:ba6ab17055df42a8e36c87",
                measurementId: "G-9803M7DPM5"
              }
            );

      const db = window.tkFirebase?.db || mod.getFirestore(app);
      window.tkFirebase = Object.assign({}, window.tkFirebase || {}, { app, db });

      const submitPrivateComment = async (commentText, setNote) => {
        const profile = getUserProfile();
        try {
          await mod.addDoc(mod.collection(db, PRIVATE_COMMENTS_COL), {
            userName: profile.name,
            userPhone: profile.phone,
            comment: commentText,
            createdAt: mod.serverTimestamp()
          });
          setNote("✔ প্রাইভেট কমেন্ট অ্যাডমিনের কাছে পাঠানো হয়েছে।", false);
        } catch (err) {
          setNote("কমেন্ট পাঠাতে সমস্যা হয়েছে।", true);
        }
      };

      const liveRef = mod.doc(db, LIVE_DOC_COL, LIVE_DOC_ID);
      mod.onSnapshot(liveRef, (snap) => {
        const data = snap.exists() ? snap.data() : { isLive: false, countdown: 0 };
        handleLiveData(data, submitPrivateComment);
      });
    } catch (err) {
      console.error("Auto-Live init error:", err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAutoLive);
  } else {
    initAutoLive();
  }
})();
