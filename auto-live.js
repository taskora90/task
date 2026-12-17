(function () {
  if (window.__taskoraAutoLiveLoaded) return;
  window.__taskoraAutoLiveLoaded = true;

  const LIVE_DOC_COL = "siteStatus";
  const LIVE_DOC_ID = "adminLive";
  const PRIVATE_COMMENTS_COL = "livePrivateComments";

  let lastVoiceSeq = -1;
  let lastLive2Seq = -1;
  let lastVoicePayload = { text: "", gender: "female" };
  let uiMounted = false;
  let audioCtx = null;

  function ensureAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playRobotTone(gender = "female") {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const notes = gender === "male" ? [220, 196, 174] : [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);

        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.1);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.11);
      });
    } catch (_) {}
  }

  function triggerVoiceOrRobotAlert(text, gender = "female") {
    const clean = String(text || "").trim();
    const g = gender === "male" ? "male" : "female";
    if (clean) {
      lastVoicePayload = { text: clean, gender: g };
    }

    playRobotTone(g);

    if (!clean || !("speechSynthesis" in window)) return;

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices() || [];

      if (voices.length > 0) {
        const bnList = voices.filter((v) => /bn|bd/i.test(v.lang));
        const pool = bnList.length ? bnList : voices;
        const picked =
          pool.find((v) =>
            g === "male"
              ? /male|david|ravi|prabhat|rishikesh/i.test(v.name)
              : /female|zira|heera|aria|samantha|google.*female/i.test(v.name)
          ) || pool[0];

        if (picked) {
          utter.voice = picked;
          utter.lang = picked.lang;
        }
      } else {
        utter.lang = "bn-BD";
      }

      utter.pitch = g === "male" ? 0.65 : 1.25;
      utter.rate = g === "male" ? 0.92 : 0.96;
      utter.volume = 1.0;

      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  function unlockAudio() {
    ensureAudioContext();
    const btn = document.getElementById("tkAlAudioBtn");
    if (btn) btn.textContent = "🔊 অডিও সক্রিয় আছে";

    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch (_) {}
    }

    triggerVoiceOrRobotAlert(
      lastVoicePayload.text || "লাইভ অডিও চালু হয়েছে",
      lastVoicePayload.gender
    );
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
        padding: 6px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .tk-al-voice-status {
        font-size: 12.5px;
        color: #cbd5e1;
        margin-top: 8px;
      }
      .tk-al-comment-wrap {
        display: flex;
        gap: 6px;
        margin-top: 10px;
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
        <button type="button" id="tkAlAudioBtn" class="tk-al-audio-btn">🔊 ভয়েস শুনতে ট্যাপ করুন</button>
      </div>
      <div id="tkAlVoiceStatus" class="tk-al-voice-status">শুধু ভয়েস সম্প্রচার চলছে...</div>
      <div id="tkAlCommentArea" style="display:none;">
        <div class="tk-al-comment-wrap">
          <input type="text" id="tkAlCommentInput" class="tk-al-comment-input" placeholder="অ্যাডমিনকে প্রাইভেট কমেন্ট লিখুন..." />
          <button type="button" id="tkAlCommentSend" class="tk-al-comment-btn">পাঠান</button>
        </div>
        <div id="tkAlCommentNote" class="tk-al-status-note"></div>
      </div>
    `;
    document.body.appendChild(box);

    document.getElementById("tkAlAudioBtn").addEventListener("click", unlockAudio);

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
    const voiceStatus = document.getElementById("tkAlVoiceStatus");
    const commentArea = document.getElementById("tkAlCommentArea");

    const isLive = Boolean(data && data.isLive);
    const countdown = Number((data && data.countdown) || 0);
    const voiceText = String((data && data.voiceText) || "").trim();
    const voiceGender = (data && data.voiceGender) || "female";
    const voiceSeq = Number((data && data.voiceSeq) || 0);
    const live2Active = Boolean(data && data.live2Active);
    const live2Text = String((data && data.live2Text) || "").trim();
    const live2Gender = (data && data.live2Gender) || "male";
    const live2Seq = Number((data && data.live2Seq) || 0);
    const commentsEnabled = Boolean(data && data.commentsEnabled === true);

    if (!isLive && countdown <= 0) {
      box.classList.remove("show");
      return;
    }

    box.classList.add("show");

    if (!isLive && countdown > 0) {
      badge.textContent = `শুরু হতে ${countdown}s`;
      badge.className = "tk-al-badge pre";
      voiceStatus.textContent = "লাইভ শুরু হওয়ার অপেক্ষায়...";
    } else {
      badge.textContent = "LIVE";
      badge.className = "tk-al-badge";
      voiceStatus.textContent = live2Active
        ? "🎙️ লাইভ ও Live 2 ভয়েস সম্প্রচার চলছে"
        : "🔊 লাইভ ভয়েস সম্প্রচার চলছে";
    }

    commentArea.style.display = commentsEnabled ? "block" : "none";

    if (voiceText && voiceSeq !== lastVoiceSeq) {
      lastVoiceSeq = voiceSeq;
      triggerVoiceOrRobotAlert(voiceText, voiceGender);
    }

    if (live2Active && live2Text && live2Seq !== lastLive2Seq) {
      lastLive2Seq = live2Seq;
      triggerVoiceOrRobotAlert(live2Text, live2Gender);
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
        } catch (_) {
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
