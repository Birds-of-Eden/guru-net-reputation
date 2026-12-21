export const manualPostingTypes = [
  { value: "social_site", label: "Social Sites", category: "Social Activity" },
  { value: "web2_site", label: "Web Sites", category: "Blog Posting" },
  { value: "other_asset", label: "Other Assets", category: "Social Activity" },
] as const

export function manualPostingType(type: string) {
  return manualPostingTypes.find((option) => option.value === type)
}
