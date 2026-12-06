import styles from "./ProfilePage.module.css";

export function ProfileLinks({ githubUrl, linkedinUrl, websiteUrl }: { githubUrl: string; linkedinUrl: string; websiteUrl: string }) {
  const links = [{ label: "GitHub", url: githubUrl }, { label: "LinkedIn", url: linkedinUrl }, { label: "웹사이트", url: websiteUrl }].filter((link) => link.url);
  if (!links.length) return null;
  return <nav className={styles.links} aria-label="프로필 링크">{links.map((link) => <a href={link.url} key={link.label} target="_blank" rel="noopener noreferrer">↗ {link.label}</a>)}</nav>;
}
