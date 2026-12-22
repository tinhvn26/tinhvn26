// Reads public GitHub data into profile/data/github.json. Needs GITHUB_TOKEN.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set, so nothing was fetched. Without fetched data, the number cards use sample data.');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(new URL('config.json', import.meta.url), 'utf8'));

async function query(text) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: text, variables: { login: username } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body)}`);
  return body.data.user;
}

// shortcut: stars and languages cover the 100 most starred repos, add paging if you own more.
const user = await query(`query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    allRepos: repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, orderBy: { field: STARGAZERS, direction: DESC }) {
      nodes { stargazerCount languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
    contributionsCollection {
      contributionYears
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
    }
  }
}`);

// One contributionsCollection covers at most a year, so all-time commits are added up year by year.
const { contributionYears, contributionCalendar } = user.contributionsCollection;
const years = contributionYears.length
  ? await query(`query($login: String!) { user(login: $login) { ${contributionYears.map((y) =>
    `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`).join(' ')} } }`)
  : {};

const languages = {};
for (const repo of user.repositories.nodes)
  for (const { size, node } of repo.languages.edges) {
    languages[node.name] ??= { name: node.name, color: node.color, size: 0 };
    languages[node.name].size += size;
  }

const LEVELS = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const data = {
  commits: Object.values(years).reduce((sum, y) => sum + y.totalCommitContributions, 0),
  pullRequests: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars: user.repositories.nodes.reduce((sum, r) => sum + r.stargazerCount, 0),
  repos: user.allRepos.totalCount,
  followers: user.followers.totalCount,
  languages: Object.values(languages).sort((a, b) => b.size - a.size),
  calendar: {
    total: contributionCalendar.totalContributions,
    days: contributionCalendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({
      date: d.date, count: d.contributionCount, level: LEVELS.indexOf(d.contributionLevel),
    })),
  },
};
await mkdir(new URL('data/', import.meta.url), { recursive: true });
await writeFile(new URL('data/github.json', import.meta.url), JSON.stringify(data, null, 2));
console.log(`Fetched @${username}: ${data.calendar.total} contributions, ${data.commits} commits, ${data.repos} repos.`);
