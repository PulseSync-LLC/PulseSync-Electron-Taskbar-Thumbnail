import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
    options: { write: { type: 'boolean' }, notes: { type: 'boolean' }, version: { type: 'string' } },
});
if ((values.write && values.notes) || (values.version && !values.notes)) {
    throw new Error('Use --write for the changelog or --notes [--version=x.y.z] for release notes.');
}

const path = new URL('../CHANGELOG.md', import.meta.url);
const changelog = readFileSync(path, 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const stable = /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/;
const start = '<!-- git history -->';
const end = '<!-- end git history -->';

function git(...args) {
    return execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trimEnd();
}

function section(heading) {
    const matches = [...changelog.matchAll(/^## (.+)$/gm)].filter((match) => heading.test(match[1]));
    if (matches.length !== 1) throw new Error(`Expected exactly one changelog section for ${heading}.`);
    const offset = matches[0].index + matches[0][0].length;
    const next = changelog.slice(offset).search(/^## /m);
    const limit = next === -1 ? changelog.length : offset + next;
    return { offset, limit, body: changelog.slice(offset, limit) };
}

function generateChangelog() {
    const { offset, limit, body: unreleased } = section(/^Unreleased$/);
    const tag = git('tag', '--merged', 'HEAD', '--sort=-version:refname')
        .split('\n')
        .find((name) => name.startsWith('v') && stable.test(name.slice(1)));
    const log = git('log', '--no-merges', '--format=%h %s', tag ? `${tag}..HEAD` : 'HEAD');
    const commits = log
        .split('\n')
        .filter(Boolean)
        .map((commit) => {
            const [hash, ...words] = commit.split(' ');
            const subject = words.join(' ').replace(/[\\`*_[\]<>]/g, '\\$&');
            return `- ${subject} (${hash})`;
        });

    // Keep hand-written entries outside the replaceable block, including edits made after a dry run.
    const first = unreleased.indexOf(start);
    const last = unreleased.indexOf(end);
    if (
        (first === -1) !== (last === -1) ||
        first > last ||
        first !== unreleased.lastIndexOf(start) ||
        last !== unreleased.lastIndexOf(end)
    ) {
        throw new Error('Malformed git history block in Unreleased.');
    }
    const reviewed = first === -1 ? unreleased : unreleased.slice(0, first) + unreleased.slice(last + end.length);
    const draft = commits.length ? `\n\n${start}\n${commits.join('\n')}\n${end}` : '';
    return changelog.slice(0, offset) + reviewed.trimEnd() + draft + '\n\n' + changelog.slice(limit);
}

function releaseNotes(version) {
    if (!stable.test(version)) throw new Error('Expected a stable version in x.y.z format.');
    const escaped = version.replaceAll('.', '\\.');
    const changes = section(new RegExp(`^\\[${escaped}\\]\\([^)]*\\) · \\d{4}-\\d{2}-\\d{2}$`)).body.trim();
    if (!changes || changes.includes(start) || changes.includes(end)) {
        throw new Error(`Review the changelog for ${version} before generating release notes.`);
    }
    const repository = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
    const npm = `https://www.npmjs.com/package/${pkg.name}/v/${version}`;
    const minimum = pkg.peerDependencies.electron.slice(2);
    const run = process.env.GITHUB_RUN_ID
        ? ` · [Release workflow](${repository}/actions/runs/${process.env.GITHUB_RUN_ID})`
        : '';
    return `## Highlights

${changes}

## Install

\`\`\`sh
npm install ${pkg.name}@${version}
\`\`\`

## Compatibility

Windows x64 with Electron ${minimum} or later. The Windows workflow tests Electron ${minimum}.0.0 and ${pkg.devDependencies.electron}.

## Downloads

Download the portable demo and SHA256SUMS from the release assets. To verify both files, run these PowerShell commands in the download directory to fetch the [npm package](${npm}) and check both SHA-256 digests.

\`\`\`powershell
npm pack ${pkg.name}@${version} --ignore-scripts
Get-Content SHA256SUMS | ForEach-Object {
    $hash, $file = $_ -split '  ', 2
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hash) { throw "Checksum mismatch for $file" }
}
\`\`\`

[Source tag](${repository}/releases/tag/v${version})${run}
`;
}

if (values.notes) {
    process.stdout.write(releaseNotes(values.version ?? pkg.version));
} else {
    const draft = generateChangelog();
    if (values.write) writeFileSync(path, draft);
    else process.stdout.write(draft);
}
