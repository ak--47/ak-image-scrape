import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '../../cli.js');

function runCli(args) {
	return spawnSync('node', [CLI, ...args], { encoding: 'utf-8' });
}

describe('cli', () => {
	it('prints help with --help', () => {
		const { stdout, status } = runCli(['--help']);
		expect(status).toBe(0);
		expect(stdout).toContain('ak-image-scrape');
		expect(stdout).toContain('--curate');
		expect(stdout).toContain('--gcs-bucket');
		expect(stdout).toContain('--prefix');
	});

	it('exits non-zero when query is missing', () => {
		const { status, stderr } = runCli([]);
		expect(status).not.toBe(0);
		expect(stderr).toMatch(/query/i);
	});

	it('shows examples in help', () => {
		const { stdout } = runCli(['--help']);
		expect(stdout).toContain('studio ghibli totoro');
		expect(stdout).toContain('fantastic four 90s');
	});

	it('rejects unknown flags in strict mode', () => {
		const { status, stderr } = runCli(['foo', '--nonsense-flag']);
		expect(status).not.toBe(0);
		expect(stderr).toMatch(/unknown|nonsense/i);
	});

	it('--dry-run with query exits cleanly without scraping', () => {
		const { status, stderr } = runCli(['totoro', '--dry-run', '--out', '/tmp/dryrun-test']);
		expect(status).toBe(0);
		expect(stderr).toContain('[dry-run]');
	});
});
