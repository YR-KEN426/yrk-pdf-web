// Rebuilds the invented drawings in this folder: dotnet run tests/fixtures/make-drawings.cs -- tests/fixtures
#:package ACadSharp@3.8.67
using ACadSharp; using ACadSharp.Entities; using ACadSharp.IO; using ACadSharp.Tables; using CSMath;
// Made-up drawing: a rectangle of 6000 x 4000 mm, Thai and Latin texts at every anchor, rotated, on layers, one of them off.
CadDocument Make(ACadSharp.Types.Units.UnitsType u) {
 var d = new CadDocument(ACadVersion.AC1032); d.Header.InsUnits = u;
 var wall = new Layer("ผนัง") { Color = new Color(1) }; var txt = new Layer("ข้อความ") { Color = new Color(5) }; var off = new Layer("ซ่อน") { IsOn = false, Color = new Color(3) };
 d.Layers.Add(wall); d.Layers.Add(txt); d.Layers.Add(off);
 void L(double a, double b, double c, double e, Layer l) => d.Entities.Add(new Line { StartPoint = new XYZ(a, b, 0), EndPoint = new XYZ(c, e, 0), Layer = l });
 L(0,0,6000,0,wall); L(6000,0,6000,4000,wall); L(6000,4000,0,4000,wall); L(0,4000,0,0,wall); L(1000,1000,1000,1500,off);
 void T(string s, double x, double y, double h, double rot = 0, Layer? l = null, TextHorizontalAlignment ha = TextHorizontalAlignment.Left, TextVerticalAlignmentType va = TextVerticalAlignmentType.Baseline, double wf = 1) { L(x-60,y,x+60,y,wall); L(x,y-60,x,y+60,wall); d.Entities.Add(new TextEntity { Value = s, InsertPoint = new XYZ(x,y,0), AlignmentPoint = new XYZ(x,y,0), Height = h, Rotation = rot * Math.PI/180, Layer = l ?? txt, HorizontalAlignment = ha, VerticalAlignment = va, WidthFactor = wf }); }
 T("ห้องนั่งเล่น ที่ ปู่ ญี่ปุ่น", 300, 3400, 200); T("LIVING ROOM", 300, 3000, 200); T("กลาง MIDDLE", 3000, 2000, 250, 0, null, TextHorizontalAlignment.Center, TextVerticalAlignmentType.Middle);
 T("ขวาบน TOP", 5800, 3700, 200, 0, null, TextHorizontalAlignment.Right, TextVerticalAlignmentType.Top); T("หมุน 90 องศา", 5500, 500, 200, 90); T("หมุน 30", 1500, 500, 200, 30); T("แคบ NARROW", 300, 2400, 200, 0, null, TextHorizontalAlignment.Left, TextVerticalAlignmentType.Baseline, 0.6); T("เลเยอร์ปิด", 3000, 1000, 200, 0, off); T("%%c50 ±0.00 45°", 300, 1500, 150);
 return d; }
var o = args[0]; DwgWriter.Write(o + "/plan.dwg", Make(ACadSharp.Types.Units.UnitsType.Millimeters)); DwgWriter.Write(o + "/nounit.dwg", Make(ACadSharp.Types.Units.UnitsType.Unitless));
DxfWriter.Write(o + "/plan.dxf", Make(ACadSharp.Types.Units.UnitsType.Millimeters), false); DxfWriter.Write(o + "/plan-binary.dxf", Make(ACadSharp.Types.Units.UnitsType.Millimeters), true);
// A room of 2000 x 1000 mm in the model, with a wall in the middle, and a sheet that shows it twice: at 1:10 and at 1:5.
var room = new CadDocument(ACadVersion.AC1032); room.Header.InsUnits = ACadSharp.Types.Units.UnitsType.Millimeters;
void Lines(Action<Line> add, params double[] p) { for (var i = 0; i < p.Length; i += 4) add(new Line { StartPoint = new XYZ(p[i], p[i + 1], 0), EndPoint = new XYZ(p[i + 2], p[i + 3], 0) }); }
Lines(room.Entities.Add, 0, 0, 2000, 0, 2000, 0, 2000, 1000, 2000, 1000, 0, 1000, 0, 1000, 0, 0, 1000, 0, 1000, 1000);
var layout = new ACadSharp.Objects.Layout("A3 Plan"); room.Layouts.Add(layout); var sheet = layout.AssociatedBlock;
Lines(sheet.Entities.Add, 0, 0, 420, 0, 420, 0, 420, 297, 420, 297, 0, 297, 0, 297, 0, 0);
sheet.Entities.Add(new Viewport { Center = new XYZ(105, 150, 0), Width = 190, Height = 100, ViewCenter = new XY(1000, 500), ViewHeight = 1000 });
sheet.Entities.Add(new Viewport { Center = new XYZ(315, 150, 0), Width = 190, Height = 100, ViewCenter = new XY(1000, 500), ViewHeight = 500 });
DxfWriter.Write(o + "/sheets.dxf", room, false);
