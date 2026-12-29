/** @copyright Copyright (c) 2026 LindemannRock */
export function certificateLines({counts, areas}, expand = false) {
  const lines = ['Certificates: ' + counts.recheck + ' to recheck, ' + counts.hold + ' on hold, ' +
    counts.unchecked + ' unchecked, ' + counts.matched + ' matched.'];
  for (const kind of ['recheck', 'hold', 'matched', 'unchecked']) {
    if (!counts[kind] || (!expand && areas.length > 5 && ['matched', 'unchecked'].includes(kind))) continue;
    const label = {recheck: 'Recheck', hold: 'On hold', matched: 'Matched', unchecked: 'Unchecked'}[kind];
    const group = areas.filter(area => area.status === kind);
    const examples = (expand ? group : group.slice(0, 5)).map(area => {
      const blockers = expand ? area.blockers : area.blockers.slice(0, 3);
      const reasons = blockers.map(b => b.targetId + ' ' + b.reason);
      if (area.blockers.length > blockers.length) reasons.push('more in --details');
      if (area.firstChange) reasons.unshift(area.firstChange.targetId + ' ' + displayPath(area.firstChange.path));
      else if (area.recorded !== 'current' && !area.blockers.some(b => b.reason === area.recorded)) reasons.unshift(area.recorded);
      return identity(area) + (reasons.length ? ' (' + reasons.join(', ') + ')' : '');
    });
    if (expand) {
      lines.push(label + ':');
      for (const example of examples) lines.push('  ' + example);
    }
    else lines.push(label + ': ' + examples.join(', ') +
      (counts[kind] > 5 ? ' and ' + (counts[kind] - 5) + ' more' : ''));
  }
  if (!expand && areas.length > 5) lines.push('Use pcw status --details with the same options to list all areas.');
  lines.push('Matches cover declared inputs only. Verify runtime dependencies and release approval separately.');
  return lines;
}

export function identity(row) {
  return [row.targetId, row.workflowId, row.claimId].join('/');
}

export function displayPath(path) {
  return JSON.stringify(path).replace(/[\p{Cf}\p{Zl}\p{Zp}\u0080-\u009f]/gu, char =>
    '\\u{' + char.codePointAt(0).toString(16) + '}');
}

export function candidateLabel(current) {
  return (current.branch === null ? 'detached HEAD' : displayPath(current.branch)) +
    ' at ' + current.commit.slice(0, 12);
}

export function dependencyLines(review, details = false) {
  if (review.status === 'unchecked') {
    return ['Dependency review: unchecked. Verify external dependencies and runtime resolution separately.'];
  }
  const {status, mappedTargets, reviews} = review;
  const lines = ['Dependency review: ' + status.toUpperCase() + ' (direct npm and Composer declarations only).'];
  if (review.skippedTargets) lines.push('Manifest review skipped for ' + review.skippedTargets.join(', ') + '. Verify these dependencies separately.');
  if (details) lines.push('Mapped: ' + mappedTargets.join(', '));
  const findings = [];
  for (const row of reviews) {
    for (const warning of row.warnings) {
      findings.push(identity(row) + ': ' + warning.finding + ' ' + warning.file + ' / ' + warning.field +
        ' / ' + warning.name + ' -> ' + warning.matches.join(', '));
    }
    if (row.unmapped) findings.push(identity(row) + ': unmapped declarations: ' + row.unmapped);
    for (const input of row.inputs) {
      if (!input.selected) findings.push(identity(row) + ': outside subject selectors: ' + input.file);
    }
  }
  const limit = details ? findings.length : Math.min(5, findings.length);
  for (let i = 0; i < limit; i++) lines.push(findings[i]);
  if (limit < findings.length) lines.push((findings.length - limit) + ' more dependency findings in --details.');
  return lines;
}
