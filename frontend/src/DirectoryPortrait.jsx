import { useState } from "react";

export function DirectoryPortrait({ src, name, fallback, viewLabel, uploadLabel, onOpen, onUpload }) {
  const [failed, setFailed] = useState(null);
  if (src && failed !== src) {
    return <button type="button" className="directory-portrait" aria-label={`${viewLabel}: ${name}`}
      onClick={() => onOpen(src)}>
      <img src={src} alt="" onError={() => setFailed(src)} />
    </button>;
  }
  return onUpload ? <label className="directory-portrait" title={uploadLabel}>
    <span aria-hidden="true">{fallback}</span>
    <input type="file" accept="image/*" aria-label={`${uploadLabel}: ${name}`} onChange={(event) => {
      const file = event.currentTarget.files[0];
      event.currentTarget.value = "";
      if (file) onUpload(file);
    }} />
  </label> : <span className="directory-portrait" aria-hidden="true">{fallback}</span>;
}
