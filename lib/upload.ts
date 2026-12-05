/** Do the file's first bytes match its declared type (PDF, JPEG, PNG, GIF, WebP)? */
export function looksLike(b: Uint8Array, type: string): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  switch (type) {
    case "application/pdf":
      return ascii(0, 1024).includes("%PDF-");
    case "image/jpeg":
      return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png":
      return b[0] === 0x89 && ascii(1, 4) === "PNG";
    case "image/gif":
      return ascii(0, 4) === "GIF8";
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    default:
      return true;
  }
}
