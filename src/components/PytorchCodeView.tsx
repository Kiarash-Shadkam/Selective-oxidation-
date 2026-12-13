import React, { useState } from 'react';
import { PYTORCH_MODULES } from '../data/pytorchModules';
import { Check, Copy, Download } from 'lucide-react';

export const PytorchCodeView: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(PYTORCH_MODULES[0].id);
  const [copied, setCopied] = useState(false);

  const activeModule = PYTORCH_MODULES.find((m) => m.id === selectedId) ?? PYTORCH_MODULES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeModule.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownload = () => {
    const blob = new Blob([activeModule.code], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeModule.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            پیاده‌سازی ماژولار PyTorch و وزن‌دهی تطبیقی (آماده اجرا)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-3xl">
            فایل‌های زیر دقیقاً معادل کدهای ذخیره‌شده در پوشه <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded" dir="ltr">/pytorch_pinn/</code> پروژه هستند و می‌توانید مستقیماً روی GPU یا CPU با PyTorch اجرا کنید.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'کپی شد' : 'کپی کد'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-cyan-700 hover:bg-cyan-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            دانلود {activeModule.filename}
          </button>
        </div>
      </div>

      {/* Module Selector Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {PYTORCH_MODULES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setSelectedId(m.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              m.id === activeModule.id
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
            }`}
          >
            <span className="font-mono">{m.filename}</span>
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-slate-900">{activeModule.titleFa}</div>
            <div className="text-xs text-slate-600 mt-0.5">{activeModule.descriptionFa}</div>
          </div>
          <span className="text-xs font-mono text-slate-500" dir="ltr">Python 3.10+ · PyTorch 2.x</span>
        </div>

        <pre
          dir="ltr"
          className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-[560px]"
        >
          <code>{activeModule.code}</code>
        </pre>
      </div>
    </div>
  );
};
