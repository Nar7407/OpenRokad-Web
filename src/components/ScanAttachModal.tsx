import React, { useRef, useState } from 'react';
import { Camera, Paperclip, Upload, X } from 'lucide-react';
import type { Language, VoucherAttachment } from '../types/models';
import { generateId } from '../db/database';
import { t, tr } from '../i18n/translations';

interface ScanAttachModalProps {
  lang?: Language;
  title: string;
  attachments: VoucherAttachment[];
  onAdd: (att: VoucherAttachment) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}

export const ScanAttachModal: React.FC<ScanAttachModalProps> = ({
  lang = 'en',
  title,
  attachments,
  onAdd,
  onRemove,
  onClose,
}) => {
  const [cameraError, setCameraError] = useState('');
  const [streamActive, setStreamActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setStreamActive(false);
  }

  async function startCamera() {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStreamActive(true);
    } catch {
      setCameraError(
        tr(
          lang,
          'Webcam/Scanner not available in this browser. Use File Upload below to attach bill photo/PDF.',
          'इस ब्राउज़र में कैमरा/स्कैनर उपलब्ध नहीं है। बिल फ़ोटो या पीडीएफ जोड़ने हेतु नीचे फ़ाइल अपलोड चुनें।'
        )
      );
    }
  }

  function captureSnapshot() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    onAdd({
      id: generateId('att'),
      fileName: `scan_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`,
      mimeType: 'image/jpeg',
      dataUrl,
      capturedAt: Date.now(),
    });
    stopCamera();
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onAdd({
          id: generateId('att'),
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          dataUrl: reader.result,
          capturedAt: Date.now(),
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-modal-title"
    >
      <div className="bg-white border border-[#CBD5E1] rounded max-w-lg w-full overflow-hidden">
        <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Paperclip className="w-3.5 h-3.5 text-amber-400" />
            <span id="scan-modal-title">
              {tr(lang, 'Scan & Attach Document', 'दस्तावेज़ स्कैन व संलग्न करें')} · {title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label={t(lang, 'close')}
            className="text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {!streamActive ? (
              <button
                type="button"
                onClick={startCamera}
                className="h-[34px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
              >
                <Camera className="w-3.5 h-3.5" />
                {tr(lang, 'Open Webcam / Document Scanner', 'कैमरा / स्कैनर खोलें')}
              </button>
            ) : (
              <button
                type="button"
                onClick={captureSnapshot}
                className="h-[34px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-[#047857] rounded hover:bg-emerald-800"
              >
                <Camera className="w-3.5 h-3.5" />
                {tr(lang, 'Capture Bill Photo', 'बिल फ़ोटो खींचें')}
              </button>
            )}

            <label className="h-[34px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {tr(lang, 'Attach Image / PDF File', 'फ़ोटो / पीडीएफ फ़ाइल जोड़ें')}
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={handleFileSelect}
                className="hidden"
              />
            </label>
          </div>

          {cameraError && <p className="text-xs text-[#B91C1C]">{cameraError}</p>}

          {streamActive && (
            <div className="border border-[#CBD5E1] rounded overflow-hidden bg-slate-950">
              <video ref={videoRef} className="w-full max-h-56 object-contain" muted playsInline />
            </div>
          )}

          <div className="border-t border-[#CBD5E1] pt-3 space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              {tr(lang, 'Attached Documents', 'संलग्न दस्तावेज़')} ({attachments.length})
            </div>
            {attachments.length === 0 ? (
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'No physical bill photos or transport receipts attached yet.',
                  'अभी तक कोई बिल फ़ोटो या बिल्टी रसीद संलग्न नहीं है।'
                )}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {attachments.map((att) => (
                  <div key={att.id} className="border border-[#CBD5E1] rounded p-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex items-center gap-2">
                      {att.mimeType.startsWith('image/') && (
                        <img
                          src={att.dataUrl}
                          alt={att.fileName}
                          className="w-9 h-9 object-cover rounded border border-slate-200 shrink-0"
                        />
                      )}
                      <span className="truncate font-mono text-[11px]">{att.fileName}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(att.id)}
                      aria-label={tr(lang, `Remove ${att.fileName}`, `${att.fileName} हटाएँ`)}
                      className="text-slate-400 hover:text-[#B91C1C]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
