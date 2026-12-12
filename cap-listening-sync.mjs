import './firebase-config.js';
import './listening-plan.js?v=3.0.0';
import {applyProgress} from './listening-progress.mjs?v=3.0.0';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {getAuth} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {getFirestore, doc, getDocFromServer, runTransaction, serverTimestamp}
  from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

const settings = window.CAP_FIREBASE;
const app = initializeApp(settings.config);
const auth = getAuth(app);
const db = getFirestore(app);
const family = ['families', settings.familyId];
const stages = globalThis.capListening.stageId;

function storedProgress(snapshot, version) {
  const note = snapshot.data()?.note;
  if (!note) return null;
  const state = JSON.parse(note);
  if (state?.version !== version || state.mode !== 'exam') throw new Error('先前作答的題庫版本不同。');
  return state;
}

function stageRecord(prior, isDone, note) {
  const previouslyDone = prior?.read && prior?.practice && prior?.correct;
  return {
    read: isDone, practice: isDone, correct: isDone, minutes: '', reason: '', note,
    recordFormat: 2,
    completedAt: isDone ? previouslyDone ? prior.completedAt ?? null : serverTimestamp() : null,
    dateOverride: null, dateReviewedAt: prior?.dateReviewedAt ?? null,
    dateReviewedBy: prior?.dateReviewedBy ?? '', dateAuditId: prior?.dateAuditId ?? '',
    updatedAt: serverTimestamp()
  };
}

export async function connectPlayer(bank, onStatus) {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('請先登入會考讀書室，再開啟本回。');
  if (!globalThis.capListening.tasks.some(task => task.id === bank.volume)) {
    throw new Error('本回沒有列入會考進度。');
  }
  const task = {version: bank.sourceSha256, keys: bank.questions.map(question => question.answer)};
  const firstRef = doc(db, ...family, 'records', stages(bank.volume, 'A'));
  const reviewRef = doc(db, ...family, 'records', stages(bank.volume, 'B'));
  const member = await getDocFromServer(doc(db, ...family, 'members', uid));
  if (member.data()?.role !== 'student') throw new Error('請使用學生帳號作答。');
  let base = storedProgress(await getDocFromServer(firstRef), task.version);

  const prefix = 'cap116:listen:' + uid + ':' + bank.volume + ':' + task.version + ':';
  const storage = window.localStorage;
  const queue = () => Object.keys(storage)
    .filter(key => key.startsWith(prefix))
    .map(key => ({key, event: JSON.parse(storage.getItem(key) || 'null')}))
    .filter(row => row.event)
    .sort((a, b) => a.event.sequence - b.event.sequence);
  const state = () => queue().reduce((prior, row) => applyProgress(prior, row.event, task) || prior, base);
  let active, retryTimer, conflicted = false;

  function flush() {
    if (auth.currentUser?.uid !== uid || conflicted) return;
    if (active) return active;
    active = (async () => {
      let queued;
      while ((queued = queue()[0])) {
        onStatus({kind: 'pending', state: state()});
        try {
          const result = await runTransaction(db, async tx => {
            const first = await tx.get(firstRef);
            const current = storedProgress(first, task.version);
            if (auth.currentUser?.uid !== uid) return {signedOut: true};
            const next = applyProgress(current, queued.event, task);
            if (!next) return {conflict: true, state: current};
            if (next !== current) {
              const earnedReview = next.earned === 5 && current?.earned !== 5;
              const review = earnedReview ? await tx.get(reviewRef) : null;
              tx.set(firstRef, stageRecord(first.data(), next.earned >= 3, JSON.stringify(next)));
              if (review && !review.data()?.completedAt) tx.set(reviewRef, stageRecord(review.data(), true, ''));
            }
            return {state: next};
          });
          if (result.signedOut) return;
          base = result.state;
          if (result.conflict) {
            for (const row of queue().filter(row => row.event.attempt === queued.event.attempt)) {
              storage.setItem('cap116:listen-conflict:' + row.key, JSON.stringify(row.event));
              storage.removeItem(row.key);
            }
            conflicted = true;
            onStatus({kind: 'conflict', state: base});
            return;
          }
          storage.removeItem(queued.key);
        } catch (error) {
          if (error.code === 'permission-denied') {
            onStatus({kind: 'denied', state: base});
            return;
          }
          onStatus({kind: 'offline', state: state()});
          clearTimeout(retryTimer);
          if (navigator.onLine) retryTimer = setTimeout(flush, 5000);
          return;
        }
      }
      onStatus({kind: 'synced', state: base});
    })().finally(() => { active = null; });
    return active;
  }

  function enqueue(event) {
    if (conflicted || auth.currentUser?.uid !== uid) throw new Error('請重新開啟本回以載入最新進度。');
    const next = applyProgress(state(), event, task);
    if (!next) throw new Error('目前進度已變更，請重新開啟。');
    const sequence = Math.max(Date.now() * 1000, (queue().at(-1)?.event.sequence || 0) + 1);
    storage.setItem(prefix + crypto.randomUUID(), JSON.stringify({...event, sequence}));
    onStatus({kind: 'pending', state: next});
    void flush();
    return next;
  }
  addEventListener('online', flush);
  addEventListener('pageshow', flush);
  if (queue().length) void flush();
  else onStatus({kind: 'synced', state: base});
  return {
    state,
    start() {
      const prior = state();
      return enqueue({kind: 'start', version: task.version, mode: 'exam', attempt: crypto.randomUUID(),
        previous: prior?.attempt ?? null, position: prior?.answers.length ?? 0});
    },
    answer(kind, attempt, position, letter) {
      return enqueue({kind, attempt, position, letter, version: task.version});
    }
  };
}
