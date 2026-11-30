import qrcode from "qrcode-generator";

/** QR code em SVG, gerado no próprio navegador (nenhum link sai para um serviço externo). */
export default function QrCode({ value, label }: { value: string; label: string }) {
  const code = qrcode(0, "M");
  code.addData(value);
  code.make();
  const size = code.getModuleCount();
  let path = "";
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) if (code.isDark(row, col)) path += `M${col + 2} ${row + 2}h1v1h-1z`;
  return <svg className="qr-code" viewBox={`0 0 ${size + 4} ${size + 4}`} role="img" aria-label={label} shapeRendering="crispEdges">
    <rect width={size + 4} height={size + 4} fill="#fff" />
    <path d={path} fill="#000" />
  </svg>;
}
