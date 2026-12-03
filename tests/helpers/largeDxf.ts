// A large drawing for performance tests: `count` LINEs in a grid of short
// segments (R2018, with handles and owners as AutoCAD writes them), plus a
// few circles, so picking and snapping have something to find.

export function largeDxf(count: number): string {
  const out: string[] = [];
  const pair = (code: number, value: string | number) =>
    out.push(String(code).padStart(3, " "), String(value));
  pair(0, "SECTION");
  pair(2, "HEADER");
  pair(9, "$ACADVER");
  pair(1, "AC1032");
  pair(9, "$HANDSEED");
  pair(5, (0x100 + count + 16).toString(16).toUpperCase());
  pair(0, "ENDSEC");
  pair(0, "SECTION");
  pair(2, "TABLES");
  pair(0, "TABLE");
  pair(2, "LAYER");
  pair(5, "2");
  pair(70, 1);
  pair(0, "LAYER");
  pair(5, "10");
  pair(2, "0");
  pair(70, 0);
  pair(62, 7);
  pair(6, "Continuous");
  pair(0, "ENDTAB");
  pair(0, "ENDSEC");
  pair(0, "SECTION");
  pair(2, "ENTITIES");
  const side = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) {
    const x = (i % side) * 10;
    const y = Math.floor(i / side) * 10;
    pair(0, "LINE");
    pair(5, (0x100 + i).toString(16).toUpperCase());
    pair(330, "1F");
    pair(100, "AcDbEntity");
    pair(8, "0");
    pair(100, "AcDbLine");
    pair(10, x);
    pair(20, y);
    pair(30, 0);
    pair(11, x + 8);
    pair(21, y + (i % 3));
    pair(31, 0);
  }
  for (let k = 0; k < 8; k++) {
    pair(0, "CIRCLE");
    pair(5, (0x100 + count + k).toString(16).toUpperCase());
    pair(330, "1F");
    pair(100, "AcDbEntity");
    pair(8, "0");
    pair(100, "AcDbCircle");
    pair(10, k * 50 + 5);
    pair(20, 5);
    pair(30, 0);
    pair(40, 3);
  }
  pair(0, "ENDSEC");
  pair(0, "EOF");
  return out.join("\r\n") + "\r\n";
}
