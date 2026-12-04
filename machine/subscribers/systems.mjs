/** The systems, as the page names them: Upptime's list (history/summary.json) with the names people know (site/names.json). */
const RAW = 'https://raw.githubusercontent.com/Aman0907/zivyaa-status/master/';
export async function systemsList() {
  const [summary, names] = await Promise.all([fetch(`${RAW}history/summary.json`).then((r) => r.json()), fetch(`${RAW}site/names.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))]);
  return summary.map(({ slug, name }) => ({ slug, name: names[slug]?.[0] || name.replace(/^.*· /, '') }));
}
