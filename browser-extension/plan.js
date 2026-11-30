/* Shared deterministic search plan, also tested outside Chrome. */
const rentalDeskPlan = (() => {
  const normalize = value => String(value || '').toLowerCase().replace(/phase\s*-?\s*iii\b/g, 'phase 3').replace(/[^a-z0-9]+/g, ' ').trim();
  const seeds = [
    {url: 'https://www.facebook.com/groups/161791347188859/', name: 'Mayur Vihar Phase 3 Delhi-110096'},
    {url: 'https://www.facebook.com/groups/337372906674472/', name: 'Flat and Flatmates Mayur Vihar & Noida'},
  ];
  const cleanKeywords = list => Array.isArray(list) ? [...new Set(list.map(k => String(k || '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(k => k.length >= 3))].slice(0, 10) : [];
  function create(area, keywords) {
    if (!area || area.country && area.country !== 'IN' || typeof area.city !== 'string' || typeof area.locality !== 'string' || area.city.length < 2 || area.locality.length < 2 || area.city.length > 100 || area.locality.length > 120) throw new Error('Choose the full search area first.');
    const parent = area.locality.split(',').at(-1).trim();
    return {routes: [
      {url: 'https://www.facebook.com/search/posts/?q=' + encodeURIComponent(`${area.locality} ${area.city} rent`), type: 'public_post_search', mode: 'posts', publicOnly: true, name: 'Area-wide public posts'},
      ...(cleanKeywords(keywords).length ? cleanKeywords(keywords).map(k => ({url: 'https://www.facebook.com/search/groups/?q=' + encodeURIComponent(k), type: 'group_discovery', mode: 'groups', name: 'Group search: ' + k})) : [
      {url: 'https://www.facebook.com/search/groups/?q=' + encodeURIComponent(`${parent} rent`), type: 'group_discovery', mode: 'groups', name: 'Local public group discovery'},
      {url: 'https://www.facebook.com/search/groups/?q=' + encodeURIComponent(`${area.city} flats flatmates rent`), type: 'group_discovery', mode: 'groups', name: 'City public group discovery'}]),
    ], seeds: area.stateCode === 'DL' && normalize(parent).includes('mayur vihar phase 3') ? seeds : []};
  }
  function matches(name, area, keywords) {
    const n = ' ' + normalize(name) + ' ';
    // With your own keywords, keep any housing group the searches return; you review the list before joining.
    if (cleanKeywords(keywords).length && /\b(rent|rental|flat|flats|flatmate|flatmates|room|rooms|pg|house|houses|home|homes|apartment|apartments|to let|tolet|accommodation|stay|living|broker|owner|property|properties|1bhk|2bhk|3bhk|bhk)\b/.test(n)) return true;
    const parent = normalize(area.locality.split(',').at(-1)).replace(/\s+phase\s+\d+$/, '');
    const city = normalize(area.city).replace(/^new /, '');
    return [parent, city].some(s => s && n.includes(' ' + s + ' '));
  }
  function groupRoutes(group, area) {
    const base = group.url.replace(/\/$/, '');
    return [
      {url: base + '/search/?q=' + encodeURIComponent(`${area.locality} rent`), type: 'group_search', name: group.name, mode: 'posts', groupUrl: base + '/', memberAllowed: group.memberAllowed === true},
      {url: base + '/', type: 'group_feed', name: group.name, mode: 'posts', groupUrl: base + '/', memberAllowed: group.memberAllowed === true},
    ];
  }
  return {create, matches, groupRoutes, limits: {batchPosts: 50, segmentPosts: 1000, milliseconds: 9 * 60000}};
})();
if (typeof module !== 'undefined') module.exports = rentalDeskPlan;
