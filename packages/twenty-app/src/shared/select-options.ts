// Builds SELECT options with stable, pre-generated ids (positional; append only).
type Color = 'green' | 'gray' | 'orange' | 'red' | 'sky' | 'blue' | 'purple' | 'yellow';

export const selectOptions = (
  ids: readonly string[],
  options: ReadonlyArray<readonly [value: string, label: string, color: Color]>,
) => {
  if (options.length > ids.length) {
    throw new Error(`selectOptions: ${options.length} options but only ${ids.length} ids`);
  }
  return options.map(([value, label, color], position) => ({
    id: ids[position],
    value,
    label,
    color,
    position,
  }));
};
