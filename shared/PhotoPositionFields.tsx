import { CENTER_PHOTO_POSITION, type PhotoPosition } from "./photoPosition";

export function PhotoPositionFields({
  value,
  onChange,
  defaultPosition = CENTER_PHOTO_POSITION,
  className,
  resetClassName,
  disabled,
}: {
  value?: PhotoPosition | null;
  onChange: (value: PhotoPosition | undefined) => void;
  defaultPosition?: PhotoPosition;
  className?: string;
  resetClassName?: string;
  disabled?: boolean;
}) {
  const position = value ?? defaultPosition;

  return (
    <fieldset className={className} disabled={disabled}>
      <legend>Photo position</legend>
      <label>
        <span>Horizontal position</span>
        <input type="range" min={0} max={100} value={position.x}
          onChange={(event) => onChange({ ...position, x: event.currentTarget.valueAsNumber })} />
      </label>
      <label>
        <span>Vertical position</span>
        <input type="range" min={0} max={100} value={position.y}
          onChange={(event) => onChange({ ...position, y: event.currentTarget.valueAsNumber })} />
      </label>
      <button type="button" className={resetClassName} disabled={!value} onClick={() => onChange(undefined)}>
        Reset position
      </button>
    </fieldset>
  );
}
