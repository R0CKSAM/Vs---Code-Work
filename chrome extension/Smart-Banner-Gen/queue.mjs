const settledStatuses = new Set(['saved', 'existing', 'skipped']);
export const isSettled = job => settledStatuses.has(job.status);
export const nextJob = jobs => jobs.find(job => !isSettled(job));
export function resolveChatTab(tabs,preferredId,path){
  const matchesPath=tab=>{try{return new URL(tab.url).pathname===path;}catch{return false;}};
  const preferred=tabs.find(tab=>tab.id===preferredId&&(!path||matchesPath(tab)));
  if(preferred)return preferred;
  if(!path)return null;
  const matches=tabs.filter(matchesPath);
  return matches.length===1?matches[0]:null;
}
export function completionMessage(jobs) {
  const skipped = jobs.filter(j => j.status === 'skipped').length;
  const review=jobs.filter(j=>j.manualReview).length;
  if(review)return `Queue finished: ${jobs.length-skipped} formats ready; ${review} formats need Manual Review${skipped>review?`; ${skipped-review} other formats skipped`:''}. Policy-refused images are excluded from automatic retries.`;
  return skipped
    ? `Queue finished: ${jobs.length - skipped} formats ready; ${skipped} skipped. Use Retry skipped to queue them again. Review artwork before publishing.`
    : 'All formats are saved. Review text, faces and branding before publishing.';
}

export function skipCurrent(state, {scope='image', reason='', at=new Date().toISOString()}={}) {
  if (!['image','format'].includes(scope)) throw Error('Choose this image or only this format.');
  const current = nextJob(state.jobs);
  if (!current) throw Error('There is no pending image to skip.');
  if (state.pending && state.pending.jobId !== current.id) throw Error('The saved checkpoint belongs to a different job. Review the queue before skipping.');
  const why = String(reason).trim().slice(0,500) || 'Manually skipped because ChatGPT did not provide a usable image.';
  let count = 0;
  const jobs = state.jobs.map(job => {
    const sameImage = (job.category || '').toLowerCase() === (current.category || '').toLowerCase()
      && job.key.toLowerCase() === current.key.toLowerCase();
    if (isSettled(job) || (scope === 'format' ? job.id !== current.id : !sameImage)) return job;
    count++;
    const event = {at, reason:why, previousStatus:job.status};
    if (job.id === current.id && state.pending) event.checkpoint = {...state.pending};
    return {...job, status:'skipped', skippedAt:at, skipReason:why,
      skipHistory:[...(job.skipHistory || []),event], note:`Skipped: ${why}`};
  });
  const remaining = nextJob(jobs);
  return {...state, jobs, pending:null, status:remaining ? 'paused' : 'complete',
    message:remaining ? `Skipped ${count} format${count===1?'':'s'} for ${current.key}. Saved outputs were kept.` : completionMessage(jobs)};
}

export function retrySkipped(state) {
  if (state.pending) throw Error('Finish or skip the current checkpoint before retrying skipped images.');
  let count = 0;
  const jobs = state.jobs.map(job => {
    if (job.status !== 'skipped' || job.manualReview) return job;
    count++;
    const next = {...job, status:'queued', note:'Queued again after skipping; previous reason remains in history.'};
    delete next.token;
    return next;
  });
  if (!count) throw Error('There are no skipped formats to retry.');
  return {...state, jobs, status:'ready', message:`${count} skipped format${count===1?'':'s'} queued again. Choose Start / Resume when ChatGPT is ready.`};
}
