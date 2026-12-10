import { crc32 } from "./checksums";
import { ArchiveError } from "./error";
import { assertArchiveMemberSizeField, assertEntryCount, assertIndexSize, assertInMemorySize } from "./limits";
import {
	assertArchivePathBytes,
	assertArchivePathString,
	canonicalLinkTarget,
	normalizeArchiveEntryPath,
} from "./paths";
import {
	type SevenZipBindPair,
	type SevenZipCoder,
	type SevenZipFolderRecord,
	SevenZipFolderSource,
} from "./sevenzip/decode";
import type { ByteSource } from "./source";
import type { ArchiveIndexEntry, FormatReader, FormatReadOptions, MemberSource } from "./types";

const SIGNATURE = Uint8Array.of(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c);
// WHATWG maps the "utf-16" label to the UTF-16LE decoder 7z names use.
const UTF16_LE = new TextDecoder("utf-16", { fatal: true });
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const FILETIME_EPOCH_MS = 11_644_473_600_000;

class HeaderReader {
	readonly bytes: Uint8Array;
	pos = 0;

	constructor(bytes: Uint8Array) {
		this.bytes = bytes;
	}

	get remaining(): number {
		return this.bytes.byteLength - this.pos;
	}

	readByte(): number {
		if (this.pos >= this.bytes.byteLength) throw new ArchiveError("无效的 7z 头：数据被截断");
		return this.bytes[this.pos++]!;
	}

	readBytes(size: number): Uint8Array {
		if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining)
			throw new ArchiveError("无效的 7z 头：数据被截断或大小无效");
		const result = this.bytes.subarray(this.pos, this.pos + size);
		this.pos += size;
		return result;
	}

	readUInt32(): number {
		const bytes = this.readBytes(4);
		return (bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) | (bytes[3]! << 24)) >>> 0;
	}

	readUInt64BigInt(): bigint {
		const bytes = this.readBytes(8);
		let value = 0n;
		for (let index = 0; index < 8; index++) value |= BigInt(bytes[index]!) << BigInt(index * 8);
		return value;
	}

	readNumberBigInt(): bigint {
		const first = this.readByte();
		let value = 0n;
		let mask = 0x80;
		for (let index = 0; index < 8; index++) {
			if ((first & mask) === 0) return value | (BigInt(first & (mask - 1)) << BigInt(index * 8));
			value |= BigInt(this.readByte()) << BigInt(index * 8);
			mask >>>= 1;
		}
		return value;
	}

	readNumber(what = "number"): number {
		const value = this.readNumberBigInt();
		if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ArchiveError(`7z ${what} 过大，无法安全读取`);
		return Number(value);
	}

	skipSizedProperty(): void {
		this.readBytes(this.readNumber("属性大小"));
	}
}

interface Digests {
	defined: boolean[];
	values: Array<number | undefined>;
}

interface SevenZipSubstream {
	folderIndex: number;
	offset: number;
	size: number;
	crc?: number;
}

interface SevenZipStreams {
	packPosition: number;
	packSizes: number[];
	packCrcs: Array<number | undefined>;
	folders: SevenZipFolderRecord[];
	substreams: SevenZipSubstream[];
}

interface FileMetadata {
	names: string[];
	emptyStreams: boolean[];
	emptyFiles: boolean[];
	antiFiles: boolean[];
	mtimes: Array<number | undefined>;
	attributes: Array<number | undefined>;
}

function readBoolVector(reader: HeaderReader, count: number): boolean[] {
	// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
	const result = new Array<boolean>(count);
	let byte = 0;
	let mask = 0;
	for (let index = 0; index < count; index++) {
		if (mask === 0) {
			byte = reader.readByte();
			mask = 0x80;
		}
		result[index] = (byte & mask) !== 0;
		mask >>>= 1;
	}
	return result;
}

function readDefinedVector(reader: HeaderReader, count: number): boolean[] {
	if (reader.readByte() !== 0) {
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		return new Array<boolean>(count).fill(true);
	}
	return readBoolVector(reader, count);
}

function readDigests(reader: HeaderReader, count: number): Digests {
	const defined = readDefinedVector(reader, count);
	// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
	const values = new Array<number | undefined>(count);
	for (let index = 0; index < count; index++) if (defined[index]) values[index] = reader.readUInt32();
	return { defined, values };
}

function expectId(reader: HeaderReader, expected: number, context: string): void {
	const actual = reader.readNumber("属性 ID");
	if (actual !== expected)
		throw new ArchiveError(
			`无效的 7z 头：期望 ${context} ID 0x${expected.toString(16)}，得到 0x${actual.toString(16)}`,
		);
}

function parseFolder(reader: HeaderReader, options: FormatReadOptions): SevenZipFolderRecord {
	const coderCount = reader.readNumber("folder coder 数");
	if (coderCount === 0 || coderCount > options.limits.maxEntries)
		throw new ArchiveError("无效的 7z folder coder 数量");
	const coders: SevenZipCoder[] = [];
	let totalInputs = 0;
	let totalOutputs = 0;
	for (let index = 0; index < coderCount; index++) {
		const flags = reader.readByte();
		if ((flags & 0xc0) !== 0) throw new ArchiveError("不支持的 7z coder 备选或保留标志");
		const idSize = flags & 0x0f;
		if (idSize === 0 || idSize > 8) throw new ArchiveError("无效的 7z coder 方法 ID 大小");
		let id = 0n;
		for (const byte of reader.readBytes(idSize)) id = (id << 8n) | BigInt(byte);
		const complex = (flags & 0x10) !== 0;
		const numInputs = complex ? reader.readNumber("coder 输入数") : 1;
		const numOutputs = complex ? reader.readNumber("coder 输出数") : 1;
		if (
			numInputs === 0 ||
			numOutputs === 0 ||
			totalInputs + numInputs > options.limits.maxEntries ||
			totalOutputs + numOutputs > options.limits.maxEntries
		) {
			throw new ArchiveError("7z coder 流数量无效或过多");
		}
		const propertySize = (flags & 0x20) !== 0 ? reader.readNumber("coder 属性大小") : 0;
		assertIndexSize(propertySize, options.limits, "coder 属性");
		const properties = reader.readBytes(propertySize).slice();
		coders.push({ id, properties, inputStart: totalInputs, outputStart: totalOutputs, numInputs, numOutputs });
		totalInputs += numInputs;
		totalOutputs += numOutputs;
	}
	const bindCount = totalOutputs - 1;
	if (bindCount < 0 || bindCount > totalInputs) throw new ArchiveError("无效的 7z folder 绑定对数量");
	const bindPairs: SevenZipBindPair[] = [];
	const usedInputs = new Set<number>();
	const usedOutputs = new Set<number>();
	for (let index = 0; index < bindCount; index++) {
		const input = reader.readNumber("绑定输入索引");
		const output = reader.readNumber("绑定输出索引");
		if (input >= totalInputs || output >= totalOutputs || usedInputs.has(input) || usedOutputs.has(output))
			throw new ArchiveError("无效的 7z folder 绑定对");
		usedInputs.add(input);
		usedOutputs.add(output);
		bindPairs.push({ input, output });
	}
	const packedCount = totalInputs - bindCount;
	const packedIndices: number[] = [];
	if (packedCount === 1) {
		for (let index = 0; index < totalInputs; index++) if (!usedInputs.has(index)) packedIndices.push(index);
	} else {
		for (let index = 0; index < packedCount; index++) {
			const packed = reader.readNumber("打包流索引");
			if (packed >= totalInputs || usedInputs.has(packed)) throw new ArchiveError("无效的 7z 打包流索引");
			usedInputs.add(packed);
			packedIndices.push(packed);
		}
	}
	if (packedIndices.length !== packedCount) throw new ArchiveError("无效的 7z folder 打包流映射");
	return { coders, bindPairs, packedIndices, unpackSizes: [], packOffsets: [], packSizes: [], packCrcs: [] };
}

function finalFolderOutput(folder: SevenZipFolderRecord): number {
	const bound = new Set(folder.bindPairs.map(pair => pair.output));
	const outputs = folder.coders.flatMap(coder =>
		Array.from({ length: coder.numOutputs }, (_, index) => coder.outputStart + index),
	);
	const final = outputs.filter(index => !bound.has(index));
	if (final.length !== 1) throw new ArchiveError("不支持含多个最终输出流的 7z folder");
	return final[0]!;
}

function parsePackInfo(reader: HeaderReader, streams: SevenZipStreams, options: FormatReadOptions): void {
	streams.packPosition = reader.readNumber("pack 位置");
	const count = reader.readNumber("pack 流数");
	if (count > options.limits.maxEntries) throw new ArchiveError("7z 的打包流过多");
	for (;;) {
		const id = reader.readNumber("PackInfo 属性 ID");
		if (id === 0) break;
		if (id === 9) {
			if (streams.packSizes.length !== 0) throw new ArchiveError("无效的重复 7z 打包大小");
			for (let index = 0; index < count; index++) streams.packSizes.push(reader.readNumber("打包流大小"));
		} else if (id === 10) {
			if (streams.packCrcs.length !== 0) throw new ArchiveError("无效的重复 7z 打包 CRC");
			streams.packCrcs = readDigests(reader, count).values;
		} else reader.skipSizedProperty();
	}
	if (streams.packSizes.length !== count) throw new ArchiveError("无效的缺少完整大小的 7z PackInfo");
	if (streams.packCrcs.length === 0) {
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		streams.packCrcs = new Array(count).fill(undefined);
	}
}

function parseUnpackInfo(reader: HeaderReader, streams: SevenZipStreams, options: FormatReadOptions): void {
	expectId(reader, 11, "Folder");
	const count = reader.readNumber("folder 数");
	if (count > options.limits.maxEntries) throw new ArchiveError("7z 的 folder 过多");
	if (reader.readByte() !== 0) throw new ArchiveError("不支持 7z 外部 folder 定义");
	for (let index = 0; index < count; index++) streams.folders.push(parseFolder(reader, options));
	expectId(reader, 12, "CodersUnpackSize");
	for (const folder of streams.folders) {
		const outputCount = folder.coders.reduce((sum, coder) => sum + coder.numOutputs, 0);
		for (let index = 0; index < outputCount; index++) folder.unpackSizes.push(reader.readNumber("coder 解压大小"));
	}
	for (;;) {
		const id = reader.readNumber("UnpackInfo 属性 ID");
		if (id === 0) break;
		if (id === 10) {
			const digests = readDigests(reader, count);
			for (let index = 0; index < count; index++) streams.folders[index]!.crc = digests.values[index];
		} else reader.skipSizedProperty();
	}
}

function parseSubStreamsInfo(reader: HeaderReader, streams: SevenZipStreams): void {
	// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
	const counts = new Array<number>(streams.folders.length).fill(1);
	let sizes: number[] | undefined;
	let rawDigests: Digests | undefined;
	for (;;) {
		const id = reader.readNumber("SubStreamsInfo 属性 ID");
		if (id === 0) break;
		if (id === 13) {
			for (let index = 0; index < counts.length; index++)
				counts[index] = reader.readNumber("folder 子流数");
		} else if (id === 9) {
			sizes = [];
			for (let folderIndex = 0; folderIndex < streams.folders.length; folderIndex++) {
				for (let index = 1; index < counts[folderIndex]!; index++) sizes.push(reader.readNumber("子流大小"));
			}
		} else if (id === 10) {
			let digestCount = 0;
			for (let index = 0; index < counts.length; index++)
				if (counts[index] !== 1 || streams.folders[index]!.crc === undefined) digestCount += counts[index]!;
			rawDigests = readDigests(reader, digestCount);
		} else reader.skipSizedProperty();
	}
	let sizeIndex = 0;
	let digestIndex = 0;
	for (let folderIndex = 0; folderIndex < streams.folders.length; folderIndex++) {
		const folder = streams.folders[folderIndex]!;
		const count = counts[folderIndex]!;
		let offset = 0;
		const folderSize = folder.unpackSizes[finalFolderOutput(folder)]!;
		for (let index = 0; index < count; index++) {
			const size =
				index + 1 === count
					? folderSize - offset
					: (sizes?.[sizeIndex++] ??
						(() => {
							throw new ArchiveError("无效的缺少大小的 7z SubStreamsInfo");
						})());
			if (size < 0 || offset + size > folderSize) throw new ArchiveError("无效的 7z 子流大小总计");
			let checksum: number | undefined;
			if (count === 1 && folder.crc !== undefined) checksum = folder.crc;
			else checksum = rawDigests?.values[digestIndex++];
			streams.substreams.push({ folderIndex, offset, size, crc: checksum });
			offset += size;
		}
		if (offset !== folderSize) throw new ArchiveError("无效的 7z 子流大小");
	}
}

function assignPackStreams(streams: SevenZipStreams, sourceSize: number): void {
	let absolute = 32 + streams.packPosition;
	const offsets: number[] = [];
	for (const size of streams.packSizes) {
		if (!Number.isSafeInteger(absolute) || absolute < 0 || size < 0 || absolute + size > sourceSize)
			throw new ArchiveError("无效的 7z 打包流范围");
		offsets.push(absolute);
		absolute += size;
	}
	let packIndex = 0;
	for (const folder of streams.folders) {
		for (let index = 0; index < folder.packedIndices.length; index++) {
			if (packIndex >= streams.packSizes.length) throw new ArchiveError("无效的 7z folder 到打包流映射");
			folder.packOffsets.push(offsets[packIndex]!);
			folder.packSizes.push(streams.packSizes[packIndex]!);
			folder.packCrcs.push(streams.packCrcs[packIndex]);
			packIndex++;
		}
	}
	if (packIndex !== streams.packSizes.length) throw new ArchiveError("无效的未使用 7z 打包流");
}

function parseStreamsInfo(reader: HeaderReader, sourceSize: number, options: FormatReadOptions): SevenZipStreams {
	const streams: SevenZipStreams = { packPosition: 0, packSizes: [], packCrcs: [], folders: [], substreams: [] };
	for (;;) {
		const id = reader.readNumber("StreamsInfo 属性 ID");
		if (id === 0) break;
		if (id === 6) parsePackInfo(reader, streams, options);
		else if (id === 7) parseUnpackInfo(reader, streams, options);
		else if (id === 8) parseSubStreamsInfo(reader, streams);
		else throw new ArchiveError(`不支持的 7z StreamsInfo 属性 ID 0x${id.toString(16)}`);
	}
	if (streams.folders.length > 0 && streams.substreams.length === 0) {
		for (let index = 0; index < streams.folders.length; index++) {
			const folder = streams.folders[index]!;
			streams.substreams.push({
				folderIndex: index,
				offset: 0,
				size: folder.unpackSizes[finalFolderOutput(folder)]!,
				crc: folder.crc,
			});
		}
	}
	assignPackStreams(streams, sourceSize);
	return streams;
}

async function decodeMetadataStreams(
	source: ByteSource,
	streams: SevenZipStreams,
	options: FormatReadOptions,
): Promise<Uint8Array[]> {
	const buffers: Uint8Array[] = [];
	for (const folder of streams.folders) {
		const size = folder.unpackSizes[finalFolderOutput(folder)]!;
		assertIndexSize(size, options.limits, "解码后头部");
		assertInMemorySize(size, options.limits);
		buffers.push(await new SevenZipFolderSource(source, folder, options.limits).read());
	}
	return buffers;
}

function selectPropertyStream(reader: HeaderReader, external: Uint8Array[]): HeaderReader {
	const isExternal = reader.readByte();
	if (isExternal === 0) return reader;
	if (isExternal !== 1) throw new ArchiveError("无效的 7z 外部属性标志");
	const index = reader.readNumber("外部属性流索引");
	const bytes = external[index];
	if (!bytes) throw new ArchiveError("无效的 7z 外部属性流索引");
	return new HeaderReader(bytes);
}

function parseNames(reader: HeaderReader, count: number, external: Uint8Array[], maxPathBytes: number): string[] {
	const values = selectPropertyStream(reader, external);
	const names: string[] = [];
	for (let index = 0; index < count; index++) {
		const start = values.pos;
		while (values.remaining >= 2 && (values.bytes[values.pos] !== 0 || values.bytes[values.pos + 1] !== 0))
			values.pos += 2;
		assertArchivePathBytes(values.pos - start, "编码后的成员路径", maxPathBytes * 2);
		if (values.remaining < 2) throw new ArchiveError("无效的 7z UTF-16 文件名表");
		let name: string;
		try {
			name = UTF16_LE.decode(values.bytes.subarray(start, values.pos));
		} catch {
			throw new ArchiveError("无效的 7z UTF-16 文件名");
		}
		values.pos += 2;
		assertArchivePathString(name, "成员路径", maxPathBytes);
		names.push(name);
	}
	return names;
}

/**
 * Read a per-file property vector: a defined-bit vector, then one `readValue` per defined file from the
 * property stream; undefined entries stay undefined.
 */
function parseDefinedProperty(
	reader: HeaderReader,
	count: number,
	external: Uint8Array[],
	readValue: (values: HeaderReader) => number | undefined,
): Array<number | undefined> {
	const defined = readDefinedVector(reader, count);
	const values = selectPropertyStream(reader, external);
	// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
	const result = new Array<number | undefined>(count);
	for (let index = 0; index < count; index++) if (defined[index]) result[index] = readValue(values);
	return result;
}

function parseTimes(reader: HeaderReader, count: number, external: Uint8Array[]): Array<number | undefined> {
	return parseDefinedProperty(reader, count, external, values => {
		const milliseconds = Number(values.readUInt64BigInt() / 10_000n) - FILETIME_EPOCH_MS;
		return Number.isFinite(milliseconds) ? milliseconds : undefined;
	});
}

function parseFilesInfo(reader: HeaderReader, external: Uint8Array[], options: FormatReadOptions): FileMetadata {
	const count = reader.readNumber("file count");
	assertEntryCount(count, options.limits);
	const metadata: FileMetadata = {
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		names: new Array<string>(count).fill(""),
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		emptyStreams: new Array<boolean>(count).fill(false),
		emptyFiles: [],
		antiFiles: [],
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		mtimes: new Array<number | undefined>(count),
		// oxlint-disable-next-line unicorn/no-new-array -- length preallocation
		attributes: new Array<number | undefined>(count),
	};
	for (;;) {
		const id = reader.readNumber("FilesInfo 属性 ID");
		if (id === 0) break;
		const size = reader.readNumber("FilesInfo 属性大小");
		assertIndexSize(size, options.limits, "文件属性");
		const property = new HeaderReader(reader.readBytes(size));
		if (id === 14) metadata.emptyStreams = readBoolVector(property, count);
		else if (id === 15) metadata.emptyFiles = readBoolVector(property, metadata.emptyStreams.filter(Boolean).length);
		else if (id === 16) metadata.antiFiles = readBoolVector(property, metadata.emptyStreams.filter(Boolean).length);
		else if (id === 17) metadata.names = parseNames(property, count, external, options.limits.maxPathBytes);
		else if (id === 20) metadata.mtimes = parseTimes(property, count, external);
		else if (id === 21)
			metadata.attributes = parseDefinedProperty(property, count, external, values => values.readUInt32());
		else if (id === 25)
			while (property.remaining > 0)
				if (property.readByte() !== 0) throw new ArchiveError("无效的非零 7z dummy 属性");
				else property.pos = property.bytes.byteLength;
		if (property.remaining !== 0) throw new ArchiveError(`无效的 7z 文件属性 0x${id.toString(16)} 长度`);
	}
	return metadata;
}

async function parseHeader(
	source: ByteSource,
	bytes: Uint8Array,
	options: FormatReadOptions,
): Promise<{ streams: SevenZipStreams; files: FileMetadata }> {
	const reader = new HeaderReader(bytes);
	expectId(reader, 1, "Header");
	let additional: Uint8Array[] = [];
	let streams: SevenZipStreams | undefined;
	let files: FileMetadata | undefined;
	for (;;) {
		const id = reader.readNumber("Header 属性 ID");
		if (id === 0) break;
		if (id === 2) {
			for (;;) {
				const propertyId = reader.readNumber("归档属性 ID");
				if (propertyId === 0) break;
				reader.skipSizedProperty();
			}
		} else if (id === 3)
			additional = await decodeMetadataStreams(source, parseStreamsInfo(reader, source.size, options), options);
		else if (id === 4) streams = parseStreamsInfo(reader, source.size, options);
		else if (id === 5) files = parseFilesInfo(reader, additional, options);
		else throw new ArchiveError(`不支持的 7z 头属性 ID 0x${id.toString(16)}`);
	}
	if (reader.remaining !== 0) throw new ArchiveError("无效的 7z 尾部头数据");
	if (!streams) streams = { packPosition: 0, packSizes: [], packCrcs: [], folders: [], substreams: [] };
	if (!files) files = { names: [], emptyStreams: [], emptyFiles: [], antiFiles: [], mtimes: [], attributes: [] };
	return { streams, files };
}

class SevenZipMemberSource implements MemberSource {
	readonly #folder: SevenZipFolderSource;
	readonly #offset: number;
	readonly #size: number;
	readonly #crc?: number;

	constructor(folder: SevenZipFolderSource, stream: SevenZipSubstream) {
		this.#folder = folder;
		this.#offset = stream.offset;
		this.#size = stream.size;
		this.#crc = stream.crc;
	}

	async read(size: number, memberPath: string): Promise<Uint8Array> {
		if (size !== this.#size)
			throw new ArchiveError(`7z 成员 '${memberPath}' 声明大小在解压期间变化`);
		const folder = await this.#folder.read();
		if (this.#offset < 0 || this.#offset + size > folder.byteLength)
			throw new ArchiveError(`无效的 7z 成员 '${memberPath}' folder 范围`);
		const bytes = folder.subarray(this.#offset, this.#offset + size);
		if (this.#crc !== undefined && crc32(bytes) !== this.#crc)
			throw new ArchiveError(`无效的 7z 成员 '${memberPath}' CRC32 不匹配`);
		return bytes.slice();
	}
}

class EmptyMemberSource implements MemberSource {
	async read(size: number, memberPath: string): Promise<Uint8Array> {
		if (size !== 0) throw new ArchiveError(`无效的空 7z 成员 '${memberPath}' 大小`);
		return new Uint8Array(0);
	}
}

const EMPTY_MEMBER_SOURCE = new EmptyMemberSource();

async function buildEntries(
	source: ByteSource,
	streams: SevenZipStreams,
	files: FileMetadata,
	options: FormatReadOptions,
): Promise<ArchiveIndexEntry[]> {
	const folderSources = streams.folders.map(folder => new SevenZipFolderSource(source, folder, options.limits));
	const entries: ArchiveIndexEntry[] = [];
	let emptyIndex = 0;
	let streamIndex = 0;
	for (let fileIndex = 0; fileIndex < files.names.length; fileIndex++) {
		const rawPath = files.names[fileIndex]!;
		const path = normalizeArchiveEntryPath(rawPath);
		const emptyStream = files.emptyStreams[fileIndex] ?? false;
		const emptyFile = emptyStream ? (files.emptyFiles[emptyIndex] ?? false) : false;
		const anti = emptyStream ? (files.antiFiles[emptyIndex] ?? false) : false;
		if (emptyStream) emptyIndex++;
		const stream = emptyStream ? undefined : streams.substreams[streamIndex++];
		if (!emptyStream && !stream) throw new ArchiveError("无效的 7z 文件到子流映射");
		if (!path || anti) continue;
		const attribute = files.attributes[fileIndex];
		const mode = attribute !== undefined && attribute >>> 16 !== 0 ? attribute >>> 16 : undefined;
		const isSymlink = mode !== undefined && (mode & 0o170000) === 0o120000;
		const isDirectory =
			(emptyStream && !emptyFile) ||
			(attribute !== undefined && (attribute & 0x10) !== 0) ||
			(mode !== undefined && (mode & 0o170000) === 0o040000);
		const size = stream?.size ?? 0;
		assertArchiveMemberSizeField(size, path);
		const entry: ArchiveIndexEntry = { path, isDirectory, size, mtimeMs: files.mtimes[fileIndex], mode };
		if (isSymlink && stream) {
			assertArchivePathBytes(size, "链接目标", options.limits.maxPathBytes);
			const member = new SevenZipMemberSource(folderSources[stream.folderIndex]!, stream);
			let target: string;
			try {
				target = UTF8.decode(await member.read(size, path));
			} catch (error) {
				if (error instanceof ArchiveError) throw error;
				throw new ArchiveError(`7z 成员 '${path}'`);
			}
			assertArchivePathString(target, "链接目标", options.limits.maxPathBytes);
			const canonical = canonicalLinkTarget(path, target);
			entry.storage = { type: "link", targetPath: canonical.targetPath, resolveTarget: canonical.resolveTarget };
		} else if (!isDirectory) {
			entry.storage = stream
				? { type: "member", source: new SevenZipMemberSource(folderSources[stream.folderIndex]!, stream) }
				: { type: "member", source: EMPTY_MEMBER_SOURCE };
		}
		entries.push(entry);
		assertEntryCount(entries.length, options.limits);
	}
	if (streamIndex !== streams.substreams.length) throw new ArchiveError("无效的未使用 7z 子流");
	return entries;
}

/** Whether bytes begin with the canonical 7z signature. */
export function sniffSevenZip(bytes: Uint8Array): boolean {
	if (bytes.byteLength < SIGNATURE.byteLength) return false;
	for (let index = 0; index < SIGNATURE.byteLength; index++) if (bytes[index] !== SIGNATURE[index]) return false;
	return true;
}

/** Index a 7z archive and lazily decode member folders on extraction. */
export const readSevenZip: FormatReader = async (source, options) => {
	try {
		if (source.size < 32) throw new ArchiveError("无效的 7z 归档：签名头被截断");
		const signatureHeader = await source.read(0, 32);
		if (!sniffSevenZip(signatureHeader)) throw new ArchiveError("无效的 7z 归档签名");
		if (signatureHeader[6] !== 0) throw new ArchiveError(`不支持的 7z 主版本 ${signatureHeader[6]}`);
		if (crc32(signatureHeader.subarray(12, 32)) !== new HeaderReader(signatureHeader.subarray(8, 12)).readUInt32())
			throw new ArchiveError("无效的 7z 起始头 CRC32 不匹配");
		const start = new HeaderReader(signatureHeader.subarray(12));
		const nextOffset = start.readUInt64BigInt();
		const nextSize = start.readUInt64BigInt();
		const nextCrc = start.readUInt32();
		if (nextOffset > BigInt(Number.MAX_SAFE_INTEGER) || nextSize > BigInt(Number.MAX_SAFE_INTEGER))
			throw new ArchiveError("7z 头部偏移或大小过大，无法安全读取");
		const headerStart = 32 + Number(nextOffset);
		const headerSize = Number(nextSize);
		assertIndexSize(headerSize, options.limits, "下一个头部");
		if (!Number.isSafeInteger(headerStart) || headerStart < 32 || headerStart + headerSize > source.size)
			throw new ArchiveError("无效的 7z 下一头范围");
		let header = await source.read(headerStart, headerStart + headerSize);
		if (crc32(header) !== nextCrc) throw new ArchiveError("无效的 7z 下一头 CRC32 不匹配");
		const first = new HeaderReader(header).readNumber("下一头部 ID");
		if (first === 23) {
			const encodedReader = new HeaderReader(header);
			encodedReader.readNumber();
			const encodedStreams = parseStreamsInfo(encodedReader, source.size, options);
			if (encodedReader.remaining !== 0) throw new ArchiveError("无效的 7z 编码头尾部数据");
			const decoded = await decodeMetadataStreams(source, encodedStreams, options);
			if (decoded.length !== 1) throw new ArchiveError("无效的 7z 编码头 folder 数量");
			header = decoded[0]!;
			if (new HeaderReader(header).readNumber("解码后头部 ID") !== 1)
				throw new ArchiveError("无效的解码后 7z 头标记");
		} else if (first !== 1) throw new ArchiveError(`不支持的 7z 下一头 ID 0x${first.toString(16)}`);
		const parsed = await parseHeader(source, header, options);
		return await buildEntries(source, parsed.streams, parsed.files, options);
	} catch (error) {
		if (error instanceof ArchiveError) throw error;
		throw new ArchiveError(`无效的 7z 归档：${error instanceof Error ? error.message : String(error)}`);
	}
};
