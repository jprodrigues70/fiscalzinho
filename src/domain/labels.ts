export function matchingLabels(labels: string[] = [], followedLabels: string[] = []) {
  const followed = new Set(followedLabels.map(label => label.toLowerCase()))
  return labels.filter(label => followed.has(label.toLowerCase()))
}
