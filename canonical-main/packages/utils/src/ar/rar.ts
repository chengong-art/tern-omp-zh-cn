import { readUInt16LE, readUInt32LE } from "./bytes";
import { crc32 } from "./checksums";
import { ArchiveError } from "./error";
import {
	assertArchiveMemberSize,
	assertArchiveMemberSizeField,
	assertEntryCount,
	assertIndexSize,
	assertInMemorySize,
} from "./limits";
import { assertArchivePathBytes, canonicalLinkTarget, normalizeArchiveEntryPath } from "./paths";
import { Rar4Decoder } from "./rar/rar4-decoder";
import { Rar5Decoder } from "./rar/rar5-decoder";
import type { ByteSource } from "./source";
import type { ArchiveIndexEntry, FormatReader, FormatReadOptions, MemberSource } from "./types";

const RAR4_MARKER = Uint8Array.of(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00);
const RAR5_MARKER = Uint8Array.of(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00);
const UTF8 = new TextDecoder("utf-8", { fatal: true });
// WHATWG maps the "latin1" label to windows-1252; bun-types only names the latter.
const LATIN1 = new TextDecoder("windows-1252");

interface RarRecord {
	format: 4 | 5;
	path: string;
	dataStart: number;
	packedSize: number;
	unpackedSize: number;
	method: number;
	version: number;
	dictionarySize: number;
	solid: boolean;
	crc?: number;
	isDirectory: boolean;
	mtimeMs?: number;
	mode?: number;
	linkTarget?: string;
	linkResolveTarget?: boolean;
}

class RarMemberSource implements MemberSource {
	readonly #archive: RarArchive;
	readonly #index: number;

	constructor(archive: RarArchive, index: number) {
		this.#archive = archive;
		this.#index = index;
	}

	async read(size: number, memberPath: string): Promise<Uint8Array> {
		return this.#archive.read(this.#index, size, memberPath);
	}
}

class RarArchive {
	readonly #source: ByteSource;
	readonly #records: RarRecord[];
	readonly #limits: FormatReadOptions["limits"];
	readonly #cache = new Map<number, Uint8Array>();
	#queue: Promise<void> = Promise.resolve();

	constructor(source: ByteSource, records: RarRecord[], options: FormatReadOptions) {
		this.#source = source;
		this.#records = records;
		this.#limits = options.limits;
	}

	member(index: number): MemberSource {
		return new RarMemberSource(this, index);
	}

	async read(index: number, size: number, memberPath: string): Promise<Uint8Array> {
		const pending = this.#queue.then(async () => {
			if (!this.#cache.has(index)) await this.#decode(index);
		});
		this.#queue = pending.catch(() => undefined);
		await pending;
		const bytes = this.#cache.get(index);
		if (!bytes) throw new ArchiveError(`解压 RAR 成员 '${memberPath}'`);
		if (bytes.byteLength !== size) {
			throw new ArchiveError(`RAR 成员 '${memberPath}' 大小不匹配（${bytes.byteLength} != ${size}）`);
		}
		return bytes.slice();
	}

	async #decode(index: number): Promise<void> {
		const target = this.#records[index];
		if (!target) throw new ArchiveError("无效的 RAR 成员索引");
		let start = index;
		if (target.solid) {
			while (start > 0 && this.#records[start]!.solid && this.#records[start - 1]!.format === target.format) start--;
		}
		const rar4Decoder = new Rar4Decoder();
		const rar5Decoder = new Rar5Decoder();
		for (let current = start; current <= index; current++) {
			const record = this.#records[current]!;
			if (record.isDirectory) continue;
			assertArchiveMemberSize(record.unpackedSize, record.path, this.#limits);
			if (record.method === 0 && record.packedSize !== record.unpackedSize) {
				corrupt("存储的成员大小不匹配");
			}
			if (record.method > 5) {
				throw new ArchiveError(
					record.format === 4
						? `不支持的 RAR4 压缩方法 0x${(record.method + 0x30).toString(16)}（用于 '${record.path}）'`
						: `不支持的 RAR5 压缩方法 ${record.method}（用于 '${record.path}）'`,
				);
			}
			if (record.method !== 0) {
				assertInMemorySize(
					record.packedSize + 2 * record.unpackedSize + 2 * record.dictionarySize + 8192,
					this.#limits,
				);
			}
			const end = checkedEnd(record.dataStart, record.packedSize, this.#source.size, "成员数据");
			const packed = await this.#source.read(record.dataStart, end);
			let output: Uint8Array;
			if (record.method === 0) {
				output = packed;
				if (record.solid) {
					if (record.format === 4) rar4Decoder.reset();
					else rar5Decoder.reset();
				}
			} else if (record.format === 5) {
				output = rar5Decoder.decode(
					packed,
					record.unpackedSize,
					record.dictionarySize,
					record.solid,
					record.version,
				);
			} else {
				output = rar4Decoder.decode(
					packed,
					record.unpackedSize,
					record.dictionarySize,
					record.solid,
					record.version,
				);
			}
			if (output.byteLength !== record.unpackedSize) corrupt(`成员 '${record.path}' 大小不匹配`);
			if (record.crc !== undefined && crc32(output) !== record.crc) {
				throw new ArchiveError(`RAR 成员 '${record.path}' CRC32 不匹配`);
			}
			this.#cache.set(current, output.slice());
		}
	}
}

/** Probe the RAR 1.5-4.x or RAR5 signature. */
export function sniffRar(bytes: Uint8Array): boolean {
	return findMarker(bytes) !== undefined;
}

/** Index a RAR4 or RAR5 archive and defer member decompression until extraction. */
export const readRar: FormatReader = async (source, options) => {
	if (!Number.isSafeInteger(source.size) || source.size < 0) {
		throw new ArchiveError("归档过大，无法安全读取");
	}
	const indexed = await indexRarMetadata(source, options);
	const bytes = sparseBytes(source.size, indexed.segments);
	const marker = indexed.marker;
	const records =
		marker.version === 5 ? parseRar5(bytes, marker.offset, options) : parseRar4(bytes, marker.offset, options);
	const archive = new RarArchive(source, records, options);
	const entries: ArchiveIndexEntry[] = [];
	for (let index = 0; index < records.length; index++) {
		const record = records[index]!;
		const entry: ArchiveIndexEntry = {
			path: record.path,
			isDirectory: record.isDirectory,
			size: record.unpackedSize,
		};
		if (record.mtimeMs !== undefined) entry.mtimeMs = record.mtimeMs;
		if (record.mode !== undefined) entry.mode = record.mode;
		if (record.linkTarget !== undefined) {
			entry.storage = {
				type: "link",
				targetPath: record.linkTarget,
				resolveTarget: record.linkResolveTarget ?? false,
			};
		} else if (!record.isDirectory) {
			entry.storage = { type: "member", source: archive.member(index) };
		}
		entries.push(entry);
	}
	return entries;
};

interface SparseSegment {
	start: number;
	bytes: Uint8Array;
}

async function indexRarMetadata(
	source: ByteSource,
	options: FormatReadOptions,
): Promise<{ marker: { version: 4 | 5; offset: number }; segments: SparseSegment[] }> {
	let probeEnd = Math.min(source.size, RAR5_MARKER.byteLength);
	let probe = await source.read(0, probeEnd);
	let marker = findMarker(probe);
	while (!marker && probeEnd < Math.min(source.size, 1024 * 1024 + RAR5_MARKER.byteLength)) {
		const nextEnd = Math.min(source.size, 1024 * 1024 + RAR5_MARKER.byteLength, Math.max(64 * 1024, probeEnd * 2));
		assertIndexSize(nextEnd, options.limits, "RAR 签名扫描");
		const next = await source.read(probeEnd, nextEnd);
		const combined = new Uint8Array(nextEnd);
		combined.set(probe);
		combined.set(next, probeEnd);
		probe = combined;
		probeEnd = nextEnd;
		marker = findMarker(probe);
	}
	if (!marker) throw new ArchiveError("无效的 RAR 归档：找不到签名");
	const segments: SparseSegment[] = [{ start: 0, bytes: probe }];
	let metadataSize = probe.byteLength;
	assertIndexSize(metadataSize, options.limits, "RAR 元数据");
	let offset = marker.offset + (marker.version === 5 ? RAR5_MARKER.byteLength : RAR4_MARKER.byteLength);
	// Read the header at `offset` up to `headerEnd` within the metadata budget and keep it as a segment.
	const readHeaderSegment = async (headerEnd: number): Promise<Uint8Array> => {
		assertIndexSize(metadataSize + headerEnd - offset, options.limits, "RAR 元数据");
		const header = await source.read(offset, headerEnd);
		segments.push({ start: offset, bytes: header });
		metadataSize += header.byteLength;
		assertIndexSize(metadataSize, options.limits, "RAR 元数据");
		return header;
	};
	while (offset < source.size) {
		if (marker.version === 5) {
			if (offset + 5 > source.size) corrupt("RAR5 头被截断");
			const prefix = await source.read(offset, Math.min(source.size, offset + 16));
			const sizeCursor = { offset: 4 };
			const headerSize = readVint(prefix, sizeCursor, prefix.byteLength, "头部大小");
			if (headerSize > 2 * 1024 * 1024) corrupt("RAR5 头超出格式上限");
			const headerEnd = checkedEnd(offset, sizeCursor.offset + headerSize, source.size, "RAR5 头部");
			const header = await readHeaderSegment(headerEnd);
			const cursor = { offset: sizeCursor.offset };
			const type = readVint(header, cursor, header.byteLength, "头部类型");
			const flags = readVint(header, cursor, header.byteLength, "头部标志");
			if ((flags & 1) !== 0) readVint(header, cursor, header.byteLength, "额外区域大小");
			const dataSize = (flags & 2) !== 0 ? readVint(header, cursor, header.byteLength, "数据大小") : 0;
			offset = checkedEnd(headerEnd, dataSize, source.size, "RAR5 数据区");
			if (type === 4 || type === 5) break;
		} else {
			if (offset + 7 > source.size) corrupt("RAR4 基本头被截断");
			const prefix = await source.read(offset, Math.min(source.size, offset + 11));
			const type = prefix[2]!;
			const flags = readUInt16LE(prefix, 3);
			const headerSize = readUInt16LE(prefix, 5);
			if (headerSize < 7) corrupt("RAR4 头大小无效");
			const headerEnd = checkedEnd(offset, headerSize, source.size, "RAR4 头部");
			const header = await readHeaderSegment(headerEnd);
			const dataSize = (flags & 0x8000) !== 0 ? readUInt32LE(header, 7) : 0;
			const dataEnd = checkedEnd(headerEnd, dataSize, source.size, "RAR4 数据区");
			if (type === 0x74 && dataSize <= options.limits.maxPathBytes) {
				const fileFields = (flags & 0x8000) !== 0 ? 11 : 7;
				if (fileFields + 21 <= header.byteLength) {
					const hostOs = header[fileFields + 4]!;
					const attributes = readUInt32LE(header, fileFields + 17);
					if (hostOs === 3 && (attributes & 0xf000) === 0xa000) {
						assertIndexSize(metadataSize + dataSize, options.limits, "RAR 元数据");
						segments.push({ start: headerEnd, bytes: await source.read(headerEnd, dataEnd) });
						metadataSize += dataSize;
						assertIndexSize(metadataSize, options.limits, "RAR 元数据");
					}
				}
			}
			offset = dataEnd;
			if (type === 0x7b || (type === 0x73 && (flags & 0x80) !== 0)) break;
		}
	}
	segments.sort((left, right) => left.start - right.start || right.bytes.byteLength - left.bytes.byteLength);
	return { marker, segments };
}

function sparseBytes(size: number, segments: SparseSegment[]): Uint8Array {
	const findSegment = (start: number, end: number): SparseSegment => {
		let low = 0;
		let high = segments.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (segments[middle]!.start <= start) low = middle + 1;
			else high = middle;
		}
		for (let index = low - 1; index >= 0; index--) {
			const segment = segments[index]!;
			if (start >= segment.start && end <= segment.start + segment.bytes.byteLength) return segment;
		}
		corrupt("RAR 解析器在索引时访问了成员载荷");
	};
	const target = Object.create(null) as Record<PropertyKey, unknown>;
	const proxy = new Proxy(target, {
		get(_object, property) {
			if (property === "byteLength" || property === "length") return size;
			if (property === "subarray") {
				return (start: number, end = size): Uint8Array => {
					const segment = findSegment(start, end);
					return segment.bytes.subarray(start - segment.start, end - segment.start);
				};
			}
			if (typeof property === "string") {
				const offset = Number(property);
				if (Number.isSafeInteger(offset) && offset >= 0) {
					const segment = findSegment(offset, offset + 1);
					return segment.bytes[offset - segment.start];
				}
			}
			return undefined;
		},
	});
	return proxy as unknown as Uint8Array;
}

function parseRar5(bytes: Uint8Array, marker: number, options: FormatReadOptions): RarRecord[] {
	const records: RarRecord[] = [];
	let offset = marker + RAR5_MARKER.byteLength;
	let sawMain = false;
	while (offset < bytes.byteLength) {
		if (offset + 5 > bytes.byteLength) corrupt("RAR5 头被截断");
		const expectedHeaderCrc = readUInt32LE(bytes, offset);
		const sizeAt = offset + 4;
		const sizeCursor = { offset: sizeAt };
		const headerSize = readVint(bytes, sizeCursor, bytes.byteLength, "头部大小");
		if (headerSize > 2 * 1024 * 1024) corrupt("RAR5 头超出格式上限");
		assertIndexSize(headerSize, options.limits, "RAR5 头部");
		const headerStart = sizeCursor.offset;
		const headerEnd = checkedEnd(headerStart, headerSize, bytes.byteLength, "RAR5 头部");
		if (crc32(bytes.subarray(sizeAt, headerEnd)) !== expectedHeaderCrc) corrupt("RAR5 头 CRC32 不匹配");
		const cursor = { offset: headerStart };
		const type = readVint(bytes, cursor, headerEnd, "头部类型");
		const flags = readVint(bytes, cursor, headerEnd, "头部标志");
		const extraSize = (flags & 1) !== 0 ? readVint(bytes, cursor, headerEnd, "额外区域大小") : 0;
		const dataSize = (flags & 2) !== 0 ? readVint(bytes, cursor, headerEnd, "数据大小") : 0;
		if ((flags & 0x18) !== 0) throw new ArchiveError("不支持多卷 RAR5 归档");
		const dataStart = headerEnd;
		const dataEnd = checkedEnd(dataStart, dataSize, bytes.byteLength, "RAR5 数据区");
		if (extraSize > headerEnd - cursor.offset) corrupt("RAR5 附加区大小无效");
		const extraStart = headerEnd - extraSize;

		if (type === 4) throw new ArchiveError("不支持加密的 RAR5 头");
		if (type === 1) {
			const archiveFlags = readVint(bytes, cursor, extraStart, "归档标志");
			if ((archiveFlags & 1) !== 0) throw new ArchiveError("不支持多卷 RAR5 归档");
			if ((archiveFlags & 8) !== 0) throw new ArchiveError("不支持 RAR5 恢复记录");
			if ((archiveFlags & 2) !== 0) readVint(bytes, cursor, extraStart, "volume number");
			sawMain = true;
		} else if (type === 2 || type === 3) {
			const fileFlags = readVint(bytes, cursor, extraStart, "文件标志");
			const unpackedSize = readVint(bytes, cursor, extraStart, "解压后大小");
			if ((fileFlags & 8) !== 0) throw new ArchiveError("不支持解压大小未知的 RAR5 成员");
			const attributes = readVint(bytes, cursor, extraStart, "文件属性");
			let mtimeMs: number | undefined;
			if ((fileFlags & 2) !== 0) {
				need(cursor.offset, 4, extraStart, "RAR5 修改时间");
				mtimeMs = readUInt32LE(bytes, cursor.offset) * 1000;
				cursor.offset += 4;
			}
			let dataCrc: number | undefined;
			if ((fileFlags & 4) !== 0) {
				need(cursor.offset, 4, extraStart, "RAR5 数据 CRC32");
				dataCrc = readUInt32LE(bytes, cursor.offset);
				cursor.offset += 4;
			}
			const compression = readVint(bytes, cursor, extraStart, "压缩信息");
			let version = compression & 0x3f;
			if (version === 1 && (compression & 0x100000) !== 0) version = 0;
			const solid = (compression & 0x40) !== 0;
			const method = (compression >>> 7) & 7;
			const dictionaryPower = (compression >>> 10) & 0x1f;
			let dictionarySize = 128 * 1024 * 2 ** dictionaryPower;
			if ((compression & 0x3f) === 1) dictionarySize += (dictionarySize * ((compression >>> 15) & 0x1f)) / 32;
			if (!Number.isSafeInteger(dictionarySize) || dictionarySize > options.limits.maxInMemorySize) {
				throw new ArchiveError(`RAR5 字典过大（${dictionarySize} 字节）`);
			}
			const hostOs = readVint(bytes, cursor, extraStart, "宿主 OS");
			const nameSize = readVint(bytes, cursor, extraStart, "文件名大小");
			assertArchivePathBytes(nameSize, "成员路径", options.limits.maxPathBytes);
			need(cursor.offset, nameSize, extraStart, "RAR5 文件名");
			let rawPath: string;
			try {
				rawPath = UTF8.decode(bytes.subarray(cursor.offset, cursor.offset + nameSize));
			} catch {
				throw new ArchiveError("无效的 RAR5 UTF-8 成员名");
			}
			cursor.offset += nameSize;
			let linkTarget: string | undefined;
			for (const extra of readExtraRecords(bytes, extraStart, headerEnd)) {
				const extraCursor = { offset: extra.start };
				if (extra.type === 1) throw new ArchiveError(`不支持加密的 RAR5 成员 '${rawPath}' is not supported`);
				if (extra.type === 3) {
					const timeFlags = readVint(bytes, extraCursor, extra.end, "时间标志");
					if ((timeFlags & 2) !== 0) {
						if ((timeFlags & 1) !== 0) {
							need(extraCursor.offset, 4, extra.end, "Unix 修改时间");
							mtimeMs = readUInt32LE(bytes, extraCursor.offset) * 1000;
						} else {
							need(extraCursor.offset, 8, extra.end, "Windows 修改时间");
							mtimeMs = filetimeMs(bytes, extraCursor.offset);
						}
					}
				} else if (extra.type === 5) {
					const redirectionType = readVint(bytes, extraCursor, extra.end, "重定向类型");
					readVint(bytes, extraCursor, extra.end, "重定向标志");
					const targetSize = readVint(bytes, extraCursor, extra.end, "链接目标大小");
					assertArchivePathBytes(targetSize, "链接目标", options.limits.maxPathBytes);
					need(extraCursor.offset, targetSize, extra.end, "链接目标");
					if (redirectionType < 1 || redirectionType > 5)
						throw new ArchiveError(`不支持的 RAR5 重定向类型 ${redirectionType}`);
					try {
						linkTarget = UTF8.decode(bytes.subarray(extraCursor.offset, extraCursor.offset + targetSize));
					} catch {
						throw new ArchiveError("无效的 RAR5 UTF-8 链接目标");
					}
				}
			}
			if (type === 2) {
				assertArchiveMemberSizeField(unpackedSize, rawPath);
				const path = normalizeArchiveEntryPath(rawPath);
				if (path) {
					let linkResolveTarget: boolean | undefined;
					if (linkTarget !== undefined) {
						const canonical = canonicalLinkTarget(path, linkTarget);
						linkTarget = canonical.targetPath;
						linkResolveTarget = canonical.resolveTarget;
					}
					const isDirectory = (fileFlags & 1) !== 0;
					records.push({
						format: 5,
						path,
						dataStart,
						packedSize: dataSize,
						unpackedSize,
						method,
						version,
						dictionarySize,
						solid,
						crc: dataCrc,
						isDirectory,
						mtimeMs,
						mode: hostOs === 1 ? attributes : undefined,
						linkTarget,
						linkResolveTarget,
					});
					assertEntryCount(records.length, options.limits);
				}
			} else if (rawPath === "RR") {
				throw new ArchiveError("不支持 RAR5 恢复记录");
			}
		} else if (type === 5) {
			const endFlags = readVint(bytes, cursor, extraStart, "结束标志");
			if ((endFlags & 1) !== 0) throw new ArchiveError("不支持多卷 RAR5 归档");
			break;
		} else if ((flags & 4) === 0) {
			throw new ArchiveError(`不支持的 RAR5 头类型 ${type}`);
		}
		offset = dataEnd;
	}
	if (!sawMain) corrupt("缺少 RAR5 主头");
	return records;
}

function parseRar4(bytes: Uint8Array, marker: number, options: FormatReadOptions): RarRecord[] {
	const records: RarRecord[] = [];
	let offset = marker + RAR4_MARKER.byteLength;
	let sawMain = false;
	while (offset < bytes.byteLength) {
		need(offset, 7, bytes.byteLength, "RAR4 基础头部");
		const headerCrc = readUInt16LE(bytes, offset);
		const type = bytes[offset + 2]!;
		const flags = readUInt16LE(bytes, offset + 3);
		const headerSize = readUInt16LE(bytes, offset + 5);
		if (headerSize < 7) corrupt("RAR4 头大小无效");
		assertIndexSize(headerSize, options.limits, "RAR4 头部");
		const headerEnd = checkedEnd(offset, headerSize, bytes.byteLength, "RAR4 头部");
		if ((crc32(bytes.subarray(offset + 2, headerEnd)) & 0xffff) !== headerCrc) corrupt("RAR4 头 CRC 不匹配");
		let dataSize = 0;
		let cursor = offset + 7;
		if ((flags & 0x8000) !== 0) {
			need(cursor, 4, headerEnd, "RAR4 附加大小");
			dataSize = readUInt32LE(bytes, cursor);
			cursor += 4;
		}
		const dataStart = headerEnd;
		let dataEnd = checkedEnd(dataStart, dataSize, bytes.byteLength, "RAR4 数据区");
		if (type === 0x73) {
			if ((flags & 1) !== 0) throw new ArchiveError("不支持多卷 RAR4 归档");
			if ((flags & 0x40) !== 0) throw new ArchiveError("不支持 RAR4 恢复记录");
			if ((flags & 0x80) !== 0) throw new ArchiveError("不支持加密的 RAR4 头");
			sawMain = true;
		} else if (type === 0x74) {
			need(cursor, 21, headerEnd, "RAR4 文件头");
			const unpackedLow = readUInt32LE(bytes, cursor);
			cursor += 4;
			const hostOs = bytes[cursor++]!;
			const dataCrc = readUInt32LE(bytes, cursor);
			cursor += 4;
			const dosTime = readUInt32LE(bytes, cursor);
			cursor += 4;
			const version = bytes[cursor++]!;
			const methodByte = bytes[cursor++]!;
			const nameSize = readUInt16LE(bytes, cursor);
			cursor += 2;
			const attributes = readUInt32LE(bytes, cursor);
			cursor += 4;
			let packedSize = dataSize;
			let unpackedSize = unpackedLow;
			if ((flags & 0x100) !== 0) {
				need(cursor, 8, headerEnd, "RAR4 高位大小");
				packedSize += readUInt32LE(bytes, cursor) * 0x100000000;
				cursor += 4;
				unpackedSize += readUInt32LE(bytes, cursor) * 0x100000000;
				cursor += 4;
				dataEnd = checkedEnd(dataStart, packedSize, bytes.byteLength, "RAR4 文件数据");
			}
			if ((flags & 3) !== 0) throw new ArchiveError("不支持多卷 RAR4 成员");
			if ((flags & 4) !== 0) throw new ArchiveError("不支持加密的 RAR4 文件数据");
			if (methodByte < 0x30 || methodByte > 0x35)
				throw new ArchiveError(`不支持的 RAR4 压缩方法 0x${methodByte.toString(16)}`);
			assertArchivePathBytes(nameSize, "成员路径", options.limits.maxPathBytes);
			need(cursor, nameSize, headerEnd, "RAR4 文件名");
			const nameBytes = bytes.subarray(cursor, cursor + nameSize);
			const rawPath = (flags & 0x200) !== 0 ? decodeRar4UnicodeName(nameBytes) : LATIN1.decode(nameBytes);
			cursor += nameSize;
			if ((flags & 0x400) !== 0) {
				need(cursor, 8, headerEnd, "RAR4 salt");
				cursor += 8;
			}
			let mtimeMs = dosTimeMs(dosTime);
			if ((flags & 0x1000) !== 0) {
				need(cursor, 2, headerEnd, "RAR4 扩展时间标志");
				const timeFlags = readUInt16LE(bytes, cursor);
				cursor += 2;
				for (let timeIndex = 0; timeIndex < 4; timeIndex++) {
					const mode = (timeFlags >>> ((3 - timeIndex) * 4)) & 15;
					if ((mode & 8) === 0) continue;
					let timeValue = dosTime;
					if (timeIndex !== 0) {
						need(cursor, 4, headerEnd, "RAR4 扩展时间");
						timeValue = readUInt32LE(bytes, cursor);
						cursor += 4;
					}
					let preciseMs = dosTimeMs(timeValue) + ((mode & 4) !== 0 ? 1000 : 0);
					let remainder = 0;
					const count = mode & 3;
					need(cursor, count, headerEnd, "RAR4 扩展时间精度");
					for (let index = 0; index < count; index++) {
						remainder |= bytes[cursor++]! << ((index + 3 - count) * 8);
					}
					preciseMs += remainder / 10000;
					if (timeIndex === 0) mtimeMs = preciseMs;
				}
			}
			assertArchiveMemberSizeField(unpackedSize, rawPath);
			const path = normalizeArchiveEntryPath(rawPath);
			if (path) {
				const directory = ((flags >>> 5) & 7) === 7;
				const mode = hostOs === 3 ? attributes : undefined;
				let linkTarget: string | undefined;
				let linkResolveTarget: boolean | undefined;
				if (mode !== undefined && (mode & 0xf000) === 0xa000) {
					if (methodByte !== 0x30 || packedSize !== unpackedSize)
						throw new ArchiveError(`不支持压缩的 RAR4 符号链接 '${path}'`);
					assertArchivePathBytes(packedSize, "链接目标", options.limits.maxPathBytes);
					const canonical = canonicalLinkTarget(path, LATIN1.decode(bytes.subarray(dataStart, dataEnd)));
					linkTarget = canonical.targetPath;
					linkResolveTarget = canonical.resolveTarget;
				}
				records.push({
					format: 4,
					path,
					dataStart,
					packedSize,
					unpackedSize,
					method: methodByte - 0x30,
					version,
					dictionarySize: rar4Dictionary(flags),
					solid: (flags & 0x10) !== 0,
					crc: dataCrc,
					isDirectory: directory,
					mtimeMs,
					mode,
					linkTarget,
					linkResolveTarget,
				});
				assertEntryCount(records.length, options.limits);
			}
		} else if (type === 0x78) {
			throw new ArchiveError("不支持 RAR4 恢复记录");
		} else if (type === 0x7b) {
			if ((flags & 1) !== 0) throw new ArchiveError("不支持多卷 RAR4 归档");
			break;
		}
		offset = dataEnd;
	}
	if (!sawMain) corrupt("缺少 RAR4 主头");
	return records;
}

function readExtraRecords(
	bytes: Uint8Array,
	start: number,
	end: number,
): Array<{ type: number; start: number; end: number }> {
	const records: Array<{ type: number; start: number; end: number }> = [];
	const cursor = { offset: start };
	while (cursor.offset < end) {
		const recordSize = readVint(bytes, cursor, end, "额外记录大小");
		const recordStart = cursor.offset;
		const recordEnd = checkedEnd(recordStart, recordSize, end, "附加记录");
		const type = readVint(bytes, cursor, recordEnd, "额外记录类型");
		records.push({ type, start: cursor.offset, end: recordEnd });
		cursor.offset = recordEnd;
	}
	return records;
}

function readVint(bytes: Uint8Array, cursor: { offset: number }, end: number, what: string): number {
	let value = 0;
	let factor = 1;
	for (let count = 0; count < 10; count++) {
		if (cursor.offset >= end) corrupt(`truncated ${what}`);
		const byte = bytes[cursor.offset++]!;
		value += (byte & 0x7f) * factor;
		if (!Number.isSafeInteger(value)) corrupt(`${what} 过大`);
		if ((byte & 0x80) === 0) return value;
		factor *= 128;
	}
	corrupt(`${what} vint 过长`);
}

function findMarker(bytes: Uint8Array): { version: 4 | 5; offset: number } | undefined {
	const limit = Math.min(bytes.byteLength, 1024 * 1024 + RAR5_MARKER.byteLength);
	for (let offset = 0; offset < limit; offset++) {
		if (matches(bytes, offset, RAR5_MARKER)) return { version: 5, offset };
		if (matches(bytes, offset, RAR4_MARKER)) return { version: 4, offset };
	}
	return undefined;
}

function matches(bytes: Uint8Array, offset: number, marker: Uint8Array): boolean {
	if (offset + marker.byteLength > bytes.byteLength) return false;
	for (let index = 0; index < marker.byteLength; index++) if (bytes[offset + index] !== marker[index]) return false;
	return true;
}

function decodeRar4UnicodeName(bytes: Uint8Array): string {
	let separator = bytes.indexOf(0);
	if (separator < 0) return LATIN1.decode(bytes);
	if (++separator >= bytes.byteLength) return LATIN1.decode(bytes.subarray(0, separator - 1));
	const highByte = bytes[separator++]!;
	let decodedPosition = 0;
	let flags = 0;
	let flagBits = 0;
	let output = "";
	while (separator < bytes.byteLength) {
		if (flagBits === 0) {
			flags = bytes[separator++]!;
			flagBits = 8;
			if (separator >= bytes.byteLength) break;
		}
		const operation = flags >>> 6;
		if (operation === 0) {
			output += String.fromCharCode(bytes[separator++]!);
			decodedPosition++;
		} else if (operation === 1) {
			output += String.fromCharCode(bytes[separator++]! + (highByte << 8));
			decodedPosition++;
		} else if (operation === 2) {
			if (separator + 1 >= bytes.byteLength) corrupt("RAR4 Unicode 名被截断");
			output += String.fromCharCode(bytes[separator]! | (bytes[separator + 1]! << 8));
			separator += 2;
			decodedPosition++;
		} else {
			let count = bytes[separator++]!;
			if ((count & 0x80) !== 0) {
				if (separator >= bytes.byteLength) corrupt("RAR4 Unicode 名校正被截断");
				const correction = bytes[separator++]!;
				count = (count & 0x7f) + 2;
				for (; count > 0 && decodedPosition < bytes.byteLength; count--, decodedPosition++) {
					output += String.fromCharCode((highByte << 8) | ((bytes[decodedPosition]! + correction) & 0xff));
				}
			} else {
				count += 2;
				for (; count > 0 && decodedPosition < bytes.byteLength; count--, decodedPosition++)
					output += String.fromCharCode(bytes[decodedPosition]!);
			}
		}
		flags = (flags << 2) & 0xff;
		flagBits -= 2;
	}
	return output;
}

function rar4Dictionary(flags: number): number {
	const index = (flags >>> 5) & 7;
	return index === 7 ? 4 * 1024 * 1024 : 64 * 1024 * 2 ** index;
}

function dosTimeMs(value: number): number {
	const second = (value & 0x1f) * 2;
	const minute = (value >>> 5) & 0x3f;
	const hour = (value >>> 11) & 0x1f;
	const day = (value >>> 16) & 0x1f;
	const month = (value >>> 21) & 0xf;
	const year = ((value >>> 25) & 0x7f) + 1980;
	return new Date(year, month - 1, day, hour, minute, second).getTime();
}

function filetimeMs(bytes: Uint8Array, offset: number): number {
	const ticks = readUInt32LE(bytes, offset) + readUInt32LE(bytes, offset + 4) * 0x100000000;
	return ticks / 10000 - 11644473600000;
}

function checkedEnd(start: number, size: number, limit: number, what: string): number {
	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) || size < 0) corrupt(`invalid ${what} 范围无效`);
	const end = start + size;
	if (!Number.isSafeInteger(end) || end < start || end > limit) corrupt(`truncated ${what}`);
	return end;
}

function need(start: number, size: number, end: number, what: string): void {
	checkedEnd(start, size, end, what);
}

function corrupt(reason: string): never {
	throw new ArchiveError(`无效的 RAR 归档：${reason}`);
}
