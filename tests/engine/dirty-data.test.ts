import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeInput, readCatalogCsv } from '../../src/engine/io.js';

const gbkHex = '636f64652c6e616d652c737065632c646f736167655f666f726d2c756e69742c7061636b6167696e675f636f64652c746965722c69735f707265736372697074696f6e2c69735f6163746976652c757064617465645f61740a59433930312cb1eebcd7bce5cde82c302e33672ccde82ccde82c502d3930312c432c747275652c747275652c323032362d31312d32355430303a30303a30302b30383a30300a';

describe('真实数据形态与脏数据健壮性', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prc-dirty-'));

  it('GBK 样例正确解码（生僻字不损坏）', () => {
    const file = join(dir, 'gbk.csv');
    writeFileSync(file, Buffer.from(gbkHex, 'hex'));
    const result = readCatalogCsv(file);
    expect(result.rows[0]?.name).toBe('鳖甲煎丸');
  });
  it('BOM 剥离', () => {
    const text = decodeInput(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('code,name\n')]), 'bom.csv');
    expect(text.startsWith('code,name')).toBe(true);
  });
  it('重复行去重计数，缺列行报错带行号', () => {
    const file = join(dir, 'dirty.csv');
    writeFileSync(file, 'code,name,spec\nYC001,甲,1\nYC001,甲,1\nYC002,乙\n');
    const result = readCatalogCsv(file);
    expect(result.stats.duplicates).toBe(1);
    expect(result.issues.some((i) => i.line === 4 && i.code === 'E1002')).toBe(true);
  });
  it('乱序行不影响结论顺序；尾部无换行不报错', () => {
    const file = join(dir, 'order.csv');
    writeFileSync(file, 'code,name\nYC2,乙\nYC1,甲');
    expect(readCatalogCsv(file).rows.map((r) => r.code)).toEqual(['YC2', 'YC1']);
  });
  it('UTF-8 生僻字原样保留', () => {
    const file = join(dir, 'rare.csv');
    writeFileSync(file, 'code,name\nYC901,多肽䗪虫胶囊\n');
    expect(readCatalogCsv(file).rows[0]?.name).toBe('多肽䗪虫胶囊');
  });
  it('清理临时目录', () => {
    rmSync(dir, { recursive: true, force: true });
  });
});
