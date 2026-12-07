import { useRef, useState } from "react";
import { Camera, Save } from "lucide-react";
import { photoObjectPosition, type PhotoPosition } from "../../../../shared/photoPosition";
import { PhotoPositionFields } from "../../../../shared/PhotoPositionFields";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";
import { useAdminIdentity } from "../../components/layout/AdminLayout";
import { Button } from "../../components/ui/button";
import { PeasToaster, toast } from "../../components/ui/toast";
import { getErrorMessage } from "../../lib/api/http";
import { uploadUserProfilePicture } from "../../lib/api/upload";
import { frameProfilePhoto, usePhotoPreview } from "../../lib/profilePhoto";

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function AdminSettingsPage() {
  const { userName, profile, updateProfile } = useAdminIdentity();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [position, setPosition] = useState<PhotoPosition>();
  const [editingPosition, setEditingPosition] = useState(false);
  const [saving, setSaving] = useState(false);
  const photoPreview = usePhotoPreview(file);
  const savedUrl = profile?.profile_picture ? withLeadingSlash(profile.profile_picture) : "";
  const previewUrl = file ? photoPreview : savedUrl;

  function selectFile(nextFile?: File) {
    if (!nextFile) return;
    if (!ACCEPTED_TYPES.has(nextFile.type)) return toast.error("Choose a valid JPEG, PNG, or WebP image.");
    if (nextFile.size > MAX_BYTES) return toast.error("Profile pictures must be 5 MB or smaller.");
    setFile(nextFile);
    setPosition(undefined);
    setEditingPosition(true);
  }

  async function save() {
    if ((!file && !position) || !previewUrl || saving) return;
    setSaving(true);
    try {
      const upload = position ? await frameProfilePhoto(previewUrl, position, file) : file;
      if (!upload) return;
      const result = await uploadUserProfilePicture(upload);
      updateProfile({ profile_picture: result.profilePicture });
      setFile(null);
      setPosition(undefined);
      setEditingPosition(false);
      toast.success("Profile picture updated.");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return <main className="peas-admin-page peas-settings-page">
    <PeasToaster />
    <AdminPageHeader eyebrow="Settings" title="Profile" description="Manage your administrator profile picture." />
    <section className="peas-admin-card peas-profile-settings-card">
      <div className="peas-profile-settings-card__avatar">
        {previewUrl ? <img src={previewUrl} alt={`${userName}'s profile`} style={{ objectPosition: photoObjectPosition(position) }} /> : <span>{initials(userName)}</span>}
      </div>
      <div className="peas-profile-settings-card__content">
        <span>Profile picture</span><h2>{userName}</h2><p>Use a JPEG, PNG, or WebP image up to 5 MB.</p>
        <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={saving} onChange={(event) => {
          selectFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }} />
        <div className="peas-profile-settings-card__actions">
          <Button variant="outline" disabled={saving} onClick={() => inputRef.current?.click()}><Camera aria-hidden="true" /> Choose picture</Button>
          {previewUrl && !editingPosition ? <Button variant="outline" disabled={saving} onClick={() => setEditingPosition(true)}>Edit position</Button> : null}
          <Button onClick={() => void save()} disabled={(!file && !position) || !previewUrl || saving}><Save aria-hidden="true" /> {saving ? "Saving…" : "Save changes"}</Button>
        </div>
        {file ? <small>Selected: {file.name}</small> : null}
        {editingPosition && previewUrl ? <PhotoPositionFields className="peas-photo-position" value={position} onChange={setPosition} disabled={saving} /> : null}
      </div>
    </section>
  </main>;
}

function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "A"; }
function withLeadingSlash(path: string) { return /^(\/|https?:)/i.test(path) ? path : `/${path}`; }
