// Web Worker entry: parsing a large DXF and building its scene happen here,
// so the page stays responsive while a drawing loads.
import { DxfViewer } from "dxf-viewer";

DxfViewer.SetupWorker();
