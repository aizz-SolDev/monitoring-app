import React, { useState } from 'react';
import { Copy, Check, Download, FileCode2 } from 'lucide-react';
import { BUNDLE_FILES, BundleFile } from '../data/optimizedBundle';

export const SourceExportView: React.FC = () => {
  const [selectedId, setSelectedId] = useState<BundleFile['id']>('server');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeFile = BUNDLE_FILES.find((f) => f.id === selectedId) || BUNDLE_FILES[0];

  const handleCopy = () => {
    navigator.clipboard?.writeText(activeFile.code).catch(() => {});
    setCopiedId(activeFile.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownload = (file: BundleFile) => {
    const blob = new Blob([file.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadAll = () => {
    BUNDLE_FILES.forEach((f, idx) => {
      window.setTimeout(() => handleDownload(f), idx * 220);
    });
  };

  const lines = activeFile.code.split('\n');

  return (
    <main className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-7 sm:py-9">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-semibold tracking-tight text-[#F3F4F6] text-balance">
            Optimized Local Host Bundle
          </h1>
          <p className="text-sm text-[#8B949E] mt-1">
            Drop-in replacement untuk folder <span className="font-mono text-[#D1D5DB]">ios-remote-desk</span> di Windows — siap pakai tanpa mengubah <span className="font-mono text-[#D1D5DB]">requirements.txt</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadAll}
          className="h-10 px-4 rounded-xl bg-[#2F81F7] hover:bg-[#256FE0] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download All 3 Files
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 mt-8">
        {/* Left 4 Columns: File Selector + Optimization Notes */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#121418] border border-white/[0.08] rounded-2xl p-2 space-y-1">
            {BUNDLE_FILES.map((file) => {
              const active = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  className={`w-full text-left px-3.5 py-3 rounded-xl transition-colors cursor-pointer ${
                    active ? 'bg-[#1D2129] text-[#F3F4F6]' : 'text-[#8B949E] hover:bg-white/[0.03] hover:text-[#E5E7EB]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold">
                      <FileCode2 className="w-4 h-4 text-[#2F81F7]" />
                      {file.filename}
                    </span>
                    <span className="text-[11px] font-mono text-[#6B7280] tabular-nums">
                      {file.code.split('\n').length} lines
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B7280] mt-1">{file.language}</div>
                </button>
              );
            })}
          </div>

          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-5">
            <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Optimasi Utama · {activeFile.filename}
            </h2>
            <p className="text-xs text-[#8B949E] mt-1.5 leading-relaxed">{activeFile.summary}</p>
            <ul className="mt-4 pt-4 border-t border-white/[0.07] space-y-2.5 text-xs text-[#D1D5DB] leading-relaxed">
              {activeFile.improvements.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono text-[#6B7280] tabular-nums shrink-0">
                    0{idx + 1}.
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-5">
            <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Cara Pakai & Build ke .exe
            </h3>
            <ol className="mt-3 space-y-2 text-xs text-[#9CA3AF] leading-relaxed list-decimal list-inside">
              <li>Download ketiga file (<span className="font-mono text-[#D1D5DB]">server.py</span>, <span className="font-mono text-[#D1D5DB]">index.html</span>, <span className="font-mono text-[#D1D5DB]">app.py</span>).</li>
              <li>Timpa file lama di folder proyek MirroringASD di laptop Windows kamu.</li>
              <li>Tes jalan lewat <span className="font-mono text-[#D1D5DB]">Run_MONITORING.bat</span> atau langsung build ulang jadi <span className="font-mono text-[#D1D5DB]">.exe</span> pakai PyInstaller seperti biasa.</li>
            </ol>
          </section>
        </div>

        {/* Right 8 Columns: Code Inspector */}
        <div className="lg:col-span-8 bg-[#121418] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col max-h-[760px]">
          <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08] bg-[#15181E]">
            <div className="min-w-0">
              <div className="font-mono text-xs font-semibold text-[#F3F4F6] truncate">
                {activeFile.filename}
              </div>
              <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                {activeFile.language} · {lines.length} lines · {(new Blob([activeFile.code]).size / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="h-9 px-3 rounded-lg bg-[#1D2129] hover:bg-[#262B36] border border-white/[0.08] text-xs font-medium text-[#E5E7EB] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {copiedId === activeFile.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleDownload(activeFile)}
                className="h-9 px-3 rounded-lg bg-[#2F81F7] hover:bg-[#256FE0] text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto bg-[#0B0C0E] p-4 font-mono text-xs leading-relaxed">
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((line, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.02]">
                    <td className="select-none pr-4 text-right text-[#4B5563] align-top w-10 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="text-[#D1D5DB] whitespace-pre">{line || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </main>
  );
};
