import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getRoutes } from './scripts/routes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 1. Obtenir toutes les routes depuis la source unique de vérité
const routes = getRoutes();
console.log(`Routes à pré-rendre (${routes.length}) :`, routes);

// Routes supplémentaires non présentes dans le sitemap (page 404 + ancres de sections)
const extraRoutes = [
  "/404",
  "/services",
  "/consultations",
  "/formules",
  "/bienfaits",
  "/avis",
  "/temoignages",
  "/a-propos",
  "/about",
  "/faq",
  "/contact",
  "/rendezvous",
];

// 2. Définir les chemins des répertoires de build
const clientBuildDir = path.resolve(__dirname, 'dist');
const serverBuildFile = path.resolve(__dirname, 'dist/server/entry-server.js');
const templatePath = path.resolve(clientBuildDir, 'index.html');

if (!fs.existsSync(templatePath)) {
  console.error("Erreur : Le build client n'a pas généré dist/index.html ! Lancez d'abord vite build.");
  process.exit(1);
}

if (!fs.existsSync(serverBuildFile)) {
  console.error("Erreur : Le build SSR n'a pas généré dist/server/entry-server.js !");
  process.exit(1);
}

// 3. Charger le template HTML de base et le module SSR
const template = fs.readFileSync(templatePath, 'utf-8');
const { render } = await import(pathToFileURL(serverBuildFile).href);

console.log("Démarrage du pré-rendu statique (SSG)...");

// 4. Parcourir chaque route et générer son fichier HTML physique
for (const route of [...routes, ...extraRoutes]) {
  try {
    console.log(`Génération du HTML pour la route : ${route}`);
    
    // Obtenir le HTML brut rendu par le serveur (avec React 19 et react-helmet-async)
    const { html } = render(route);

    // Extraire les balises SEO (hoistées par React 19 au début du rendu string)
    const titleMatch = html.match(/<title>.*?<\/title>/i);
    const metaMatches = Array.from(html.matchAll(/<meta[^>]*?\/?>/gi)).map(m => m[0]);
    const linkMatches = Array.from(html.matchAll(/<link[^>]*?\/?>/gi)).map(m => m[0]);
    const scriptTags = Array.from(html.matchAll(/<script type="application\/ld\+json">.*?<\/script>/gi)).map(m => m[0]);

    // Nettoyer le HTML restant pour la div #root (retirer les balises hoistées du body)
    const cleanHtml = html
      .replace(/<title>.*?<\/title>/i, '')
      .replaceAll(/<meta[^>]*?\/?>/gi, '')
      .replaceAll(/<link[^>]*?\/?>/gi, '')
      .replaceAll(/<script type="application\/ld\+json">.*?<\/script>/gi, '');

    // Supprimer du template UNIQUEMENT les balises que le SSR fournit en remplacement.
    // (Pages sans Helmet — ex. accueil — conservent celles du template index.html.)
    let cleanTemplate = template;
    if (titleMatch) cleanTemplate = cleanTemplate.replace(/<title>[^<]*<\/title>/i, '');
    if (metaMatches.some(m => /name="description"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*name="description"[^>]*>/i, '');
    if (metaMatches.some(m => /name="keywords"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*name="keywords"[^>]*>/i, '');
    if (metaMatches.some(m => /name="robots"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*name="robots"[^>]*>/i, '');
    if (metaMatches.some(m => /property="og:type"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*property="og:type"[^>]*>/i, '');
    if (metaMatches.some(m => /property="og:url"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*property="og:url"[^>]*>/i, '');
    if (metaMatches.some(m => /property="og:title"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*property="og:title"[^>]*>/i, '');
    if (metaMatches.some(m => /property="og:description"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*property="og:description"[^>]*>/i, '');
    if (metaMatches.some(m => /name="twitter:title"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*name="twitter:title"[^>]*>/i, '');
    if (metaMatches.some(m => /name="twitter:description"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*name="twitter:description"[^>]*>/i, '');
    if (metaMatches.some(m => /property="twitter:url"/i.test(m))) cleanTemplate = cleanTemplate.replace(/<meta[^>]*property="twitter:url"[^>]*>/i, '');
    if (linkMatches.some(l => /rel="canonical"/i.test(l))) cleanTemplate = cleanTemplate.replace(/<link[^>]*rel="canonical"[^>]*>/i, '');

    // Préparer l'injection dans le <head>
    const headInject = `
      ${titleMatch ? titleMatch[0] : ''}
      ${metaMatches.join('\n')}
      ${linkMatches.join('\n')}
      ${scriptTags.join('\n')}
    `;

    // Injecter les balises dans le <head> et le contenu dans la div #root
    const finalHtml = cleanTemplate
      .replace('</head>', `${headInject}</head>`)
      .replace('<div id="root"></div>', `<div id="root">${cleanHtml}</div>`);

    // Déterminer le chemin de sortie physique
    let outputPath;
    if (route === '/') {
      outputPath = path.resolve(clientBuildDir, 'index.html');
    } else if (route === '/404') {
      // Vercel sert 404.html à la racine avec un vrai statut 404
      outputPath = path.resolve(clientBuildDir, '404.html');
    } else {
      // Supprimer le slash de début et s'assurer que c'est un sous-dossier avec index.html
      const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
      const routeDir = path.resolve(clientBuildDir, cleanRoute);
      if (!fs.existsSync(routeDir)) {
        fs.mkdirSync(routeDir, { recursive: true });
      }
      outputPath = path.resolve(routeDir, 'index.html');
    }

    // Écrire le fichier final
    fs.writeFileSync(outputPath, finalHtml, 'utf-8');
  } catch (err) {
    console.error(`Erreur de pré-rendu pour la route ${route} :`, err);
  }
}

// 5. Supprimer le dossier temporaire dist/server car Vercel n'en a pas besoin pour servir les fichiers statiques
try {
  const serverDir = path.resolve(clientBuildDir, 'server');
  if (fs.existsSync(serverDir)) {
    fs.rmSync(serverDir, { recursive: true, force: true });
    console.log("Dossier de build SSR temporaire supprimé.");
  }
} catch (e) {
  console.warn("Impossible de supprimer le dossier de build SSR temporaire :", e.message);
}

console.log("Pré-rendu statique (SSG) terminé avec succès !");
