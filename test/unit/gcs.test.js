import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseGsUri, uploadToGcs } from '../../lib/gcs.js';

describe('parseGsUri', () => {
	it('parses bucket + prefix', () => {
		expect(parseGsUri('gs://my-bucket/path/to/folder/')).toEqual({
			bucket: 'my-bucket', prefix: 'path/to/folder/',
		});
	});
	it('appends trailing slash to prefix', () => {
		expect(parseGsUri('gs://my-bucket/foo')).toEqual({ bucket: 'my-bucket', prefix: 'foo/' });
	});
	it('handles bucket-only URI', () => {
		expect(parseGsUri('gs://my-bucket')).toEqual({ bucket: 'my-bucket', prefix: '' });
	});
	it('throws on invalid scheme', () => {
		expect(() => parseGsUri('s3://foo/bar')).toThrow(/Invalid GCS URI/);
	});
});

/**
 * Build a fake Storage instance whose .bucket().upload() respects a per-call
 * behavior table: throw → throw, ok → resolve.
 */
function makeFakeStorage(behavior) {
	let callCount = 0;
	const upload = vi.fn(async () => {
		const action = behavior[callCount++] ?? 'ok';
		if (typeof action === 'object' && action.throw) {
			throw action.throw;
		}
		return [{}];
	});
	return {
		bucket: vi.fn(() => ({ upload })),
		_upload: upload,
	};
}

describe('uploadToGcs', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('uploads each file once on happy path', async () => {
		const storage = makeFakeStorage(['ok', 'ok', 'ok']);
		const result = await uploadToGcs({
			files: ['/tmp/a.png', '/tmp/b.png', '/tmp/c.png'],
			gcsUri: 'gs://my-bucket/art/',
			concurrency: 2,
			_storage: storage,
		});
		expect(result.uploaded).toBe(3);
		expect(result.failed).toBe(0);
		expect(storage._upload).toHaveBeenCalledTimes(3);
		expect(storage._upload).toHaveBeenCalledWith('/tmp/a.png', { destination: 'art/a.png' });
	});

	it('retries on 5xx then succeeds', async () => {
		const err500 = Object.assign(new Error('boom'), { code: 503 });
		const storage = makeFakeStorage([{ throw: err500 }, 'ok']);
		const result = await uploadToGcs({
			files: ['/tmp/a.png'],
			gcsUri: 'gs://b/',
			retries: 3,
			_storage: storage,
		});
		expect(result.uploaded).toBe(1);
		expect(result.failed).toBe(0);
		expect(storage._upload).toHaveBeenCalledTimes(2);
	});

	it('aborts on 4xx (no retry)', async () => {
		const err403 = Object.assign(new Error('forbidden'), { code: 403 });
		const storage = makeFakeStorage([{ throw: err403 }, { throw: err403 }, { throw: err403 }]);
		const result = await uploadToGcs({
			files: ['/tmp/a.png'],
			gcsUri: 'gs://b/',
			retries: 3,
			_storage: storage,
		});
		expect(result.failed).toBe(1);
		expect(result.uploaded).toBe(0);
		expect(storage._upload).toHaveBeenCalledTimes(1);
	});

	it('retries on 429 (rate limit)', async () => {
		const err429 = Object.assign(new Error('rate'), { code: 429 });
		const storage = makeFakeStorage([{ throw: err429 }, 'ok']);
		const result = await uploadToGcs({
			files: ['/tmp/a.png'],
			gcsUri: 'gs://b/',
			retries: 3,
			_storage: storage,
		});
		expect(result.uploaded).toBe(1);
		expect(storage._upload).toHaveBeenCalledTimes(2);
	});

	it('returns parsed bucket + prefix in result', async () => {
		const storage = makeFakeStorage([]);
		const result = await uploadToGcs({
			files: [],
			gcsUri: 'gs://foo/bar/',
			_storage: storage,
		});
		expect(result.bucket).toBe('foo');
		expect(result.prefix).toBe('bar/');
	});
});
