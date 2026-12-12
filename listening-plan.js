(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.capListening = api;
})(globalThis, function () {
  const start = '2026-12-12';
  const firstRound = 30;
  const lastRound = 150;
  const examDay = '2027-05-15';
  const weeklyBreak = date => [1, 3].includes(new Date(date + 'T00:00:00Z').getUTCDay());
  const skips = new Set(['2026-12-23', '2026-12-24', '2026-12-25']);
  const tasks = [];
  for (let date = new Date(start), round = firstRound; round <= lastRound; date.setUTCDate(date.getUTCDate() + 1)) {
    const due = date.toISOString().slice(0, 10);
    if (due >= examDay) break;
    if (weeklyBreak(due) || skips.has(due)) continue;
    tasks.push({date: due, id: 'L' + String(round).padStart(3, '0'), round});
    round++;
  }
  const stageId = (id, stage) => 'EL-' + id + '-' + stage;
  function getProgress(task, records, completion) {
    const first = records[stageId(task.id, 'A')];
    const review = records[stageId(task.id, 'B')];
    let data = {};
    if (first?.note) try { data = JSON.parse(first.note); } catch {}
    return {
      answered: Array.isArray(data?.answers) ? data.answers.length : 0,
      wrong: Array.isArray(data?.wrong) ? data.wrong.length : 0,
      retried: Array.isArray(data?.retry) ? data.retry.length : 0,
      firstOn: completion.completedOn(first),
      reviewOn: completion.completedOn(review)
    };
  }
  function reward(task, progress, today) {
    const firstOn = progress.firstOn && progress.firstOn <= today ? progress.firstOn : '';
    const reviewOn = progress.reviewOn && progress.reviewOn <= today ? progress.reviewOn : '';
    return {
      earned: (firstOn && firstOn <= task.date ? 3 : 0) + (reviewOn && reviewOn <= task.date ? 2 : 0),
      deducted: (reviewOn || today) > task.date ? 1 : 0,
      done: Boolean(reviewOn)
    };
  }
  return {tasks, stageId, getProgress, reward, weeklyBreak};
});
