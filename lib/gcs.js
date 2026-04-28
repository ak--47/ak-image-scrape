/**
 * Parallel upload to Google Cloud Storage.
 *
 * Parses gs://bucket/prefix/, uploads files via @google-cloud/storage with
 * bounded concurrency and retry on 5xx via p-retry.
 */
import path from 'node:path';
import { Storage } from '@google-cloud/storage';
import pLimit from 'p-limit';
import pRetry, { AbortError } from 'p-retry';

/**
 * Parse a gs:// URI into bucket name + key prefix.
 * @param {string} gsUri  e.g. gs://my-bucket/path/to/folder/
 * @returns {{bucket: string, prefix: string}}
 */
export function parseGsUri(gsUri) {
	if (!gsUri.startsWith('gs://')) {
		throw new Error(`Invalid GCS URI (must start with gs://): ${gsUri}`);
	}
	const stripped = gsUri.slice('gs://'.length);
	const slashIdx = stripped.indexOf('/');
	if (slashIdx === -1) {
		return { bucket: stripped, prefix: '' };
	}
	const bucket = stripped.slice(0, slashIdx);
	let prefix = stripped.slice(slashIdx + 1);
	if (prefix && !prefix.endsWith('/')) prefix += '/';
	return { bucket, prefix };
}

/**
 * @typedef {Object} GcsUploadOptions
 * @property {string[]} files          Local file paths
 * @property {string} gcsUri           Destination, e.g. gs://my-bucket/path/
 * @property {number} [concurrency]    Default 50
 * @property {number} [retries]        Default 3
 * @property {boolean} [verbose]
 * @property {Storage} [_storage]      Override Storage instance (for tests)
 */

/**
 * @typedef {Object} GcsUploadResult
 * @property {number} uploaded
 * @property {number} failed
 * @property {string} bucket
 * @property {string} prefix
 */

/**
 * Upload files to GCS in parallel.
 * @param {GcsUploadOptions} opts
 * @returns {Promise<GcsUploadResult>}
 */
export async function uploadToGcs(opts) {
	const { bucket: bucketName, prefix } = parseGsUri(opts.gcsUri);
	const concurrency = opts.concurrency ?? 50;
	const retries = opts.retries ?? 3;

	const storage = opts._storage ?? new Storage();
	const bucket = storage.bucket(bucketName);

	const limit = pLimit(concurrency);
	let uploaded = 0;
	let failed = 0;

	const tasks = opts.files.map(file => limit(async () => {
		const destination = `${prefix}${path.basename(file)}`;
		try {
			await pRetry(
				async () => {
					try {
						await bucket.upload(file, { destination });
					} catch (e) {
						const code = /** @type {any} */ (e)?.code;
						// Don't retry 4xx (except 408/429)
						if (typeof code === 'number' && code >= 400 && code < 500 && code !== 408 && code !== 429) {
							throw new AbortError(/** @type {any} */ (e));
						}
						throw e;
					}
				},
				{ retries, factor: 2, minTimeout: 500 }
			);
			uploaded++;
			if (opts.verbose && uploaded % 100 === 0) {
				console.error(`[gcs] uploaded ${uploaded}/${opts.files.length}`);
			}
		} catch (e) {
			failed++;
			console.error(`[gcs] FAILED ${path.basename(file)}: ${e instanceof Error ? e.message : e}`);
		}
	}));

	await Promise.all(tasks);
	console.error(`[gcs] done: uploaded=${uploaded}  failed=${failed}  → gs://${bucketName}/${prefix}`);
	return { uploaded, failed, bucket: bucketName, prefix };
}
