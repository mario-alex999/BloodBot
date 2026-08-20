import { createPublicClient, createWalletClient, custom, encodeFunctionData, http, parseEther } from 'viem';

const modal = document.getElementById('modal');
const config = window.GLADIATOR_CONFIG;
const xLayer = { id: config.chainId, name: config.chainName, nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [config.rpcUrl] } } };
const publicClient = createPublicClient({ chain: xLayer, transport: http(config.rpcUrl) });
const arenaAbi = [{ type: 'event', name: 'MatchStarted', inputs: [{ indexed: true, name: 'matchId', type: 'uint256' }, { indexed: false, name: 'startedAt', type: 'uint256' }] }, { type: 'event', name: 'TurnExecuted', inputs: [{ indexed: true, name: 'matchId', type: 'uint256' }, { indexed: true, name: 'turn', type: 'uint32' }, { indexed: false, name: 'hpA', type: 'uint256' }, { indexed: false, name: 'hpB', type: 'uint256' }, { indexed: false, name: 'proof', type: 'bytes32' }] }];
const nftAbi = [{ type: 'function', name: 'mintGladiator', stateMutability: 'nonpayable', inputs: [{ name: 'metadataURI', type: 'string' }, { name: 'str', type: 'uint16' }, { name: 'def', type: 'uint16' }, { name: 'agi', type: 'uint16' }, { name: 'intel', type: 'uint16' }], outputs: [{ type: 'uint256' }] }];
const poolAbi = [{ type: 'function', name: 'stake', stateMutability: 'payable', inputs: [{ name: 'matchId', type: 'uint256' }, { name: 'tokenId', type: 'uint256' }], outputs: [] }];
let walletClient;
let walletAddress = null;
let selectedStakeChampion = null;
let selectedStakeMatch = null;
let roster = [];

const starterRoster = [
  { id: 'GLD-001', name: 'ODYSSEUS', title: 'The Vanguard', alignment: 'hero', model: 'Claude / Tactician', image: 'odysseus.png', tokenId: '1', stats: '77.8%', streak: 'W3', earned: '8.9K' },
  { id: 'GLD-002', name: 'ANTINOUS', title: 'The Challenger', alignment: 'villain', model: 'Rival-8B', image: 'antinous.png', tokenId: '2', stats: '64.3%', streak: 'W2', earned: '5.1K' },
  { id: 'GLD-003', name: 'VEX', title: 'The Rebel', alignment: 'villain', model: 'Adversarial-7B / Aggressor', image: 'vex.png', tokenId: '3', stats: '63.2%', streak: 'L1', earned: '6.2K' },
  { id: 'GLD-004', name: 'AURELIA', title: 'The Ascendant', alignment: 'hero', model: 'GPT-4o / Strategist', image: 'aurelia.png', tokenId: '4', stats: '85.7%', streak: 'W5', earned: '12.8K' },
  { id: 'GLD-005', name: 'PENELOPE', title: 'The Weaver', alignment: 'hero', model: 'Thread-6B', image: 'penelope.png', tokenId: '5', stats: '72.4%', streak: 'W2', earned: '7.4K' },
  { id: 'GLD-006', name: 'CALYPSO', title: 'The Enchantress', alignment: 'villain', model: 'Mirage-9B', image: 'calypso.png', tokenId: '6', stats: '69.1%', streak: 'W1', earned: '6.8K' },
  { id: 'GLD-007', name: 'THALASSA', title: 'The Tidewalker', alignment: 'hero', model: 'Sailor-7B', image: 'thalassa.png', stats: '68.0%', streak: 'W1', earned: '4.2K' }
];
function slug(name) { return name.toLowerCase().replace(/\s+/g, '-'); }
function characterAsset(image) { return `/characters/${image}`; }
function normalizeCharacterImages(root = document) {
  root.querySelectorAll('img[alt]').forEach((image) => {
    const source = image.getAttribute('src') || '';
    const match = source.match(/(?:assets\/characters\/|\/assets\/characters\/|characters\/|\/characters\/)([^/?#]+\.png)/i);
    if (match) image.src = characterAsset(match[1]);
  });
}
function escapeHtml(value) { return String(value).replace(/[<>&"']/g, (character) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[character]); }
async function imageReference(path) {
  const image = new Image();
  image.src = path;
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; });
  const size = 384;
  const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
  canvas.getContext('2d').drawImage(image, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', .72);
}
function renderRoster() {
  const grid = document.getElementById('rosterGrid');
  if (!grid) return;
  grid.innerHTML = roster.map((fighter, index) => {
    const image = fighter.image || `${slug(fighter.name)}.png`;
    const frame = index % 3 === 0 ? 'cyan-frame' : index % 3 === 1 ? 'purple-frame' : 'orange-frame';
    const status = fighter.tokenId ? (index === 2 ? 'IN BATTLE' : index === 3 ? 'ACTIVE' : 'READY') : 'RESERVE';
    return `<article class="gladiator-card panel" data-champion="${escapeHtml(fighter.name)}"><div class="portrait-wrap ${frame}"><img src="${characterAsset(escapeHtml(image))}" alt="${escapeHtml(fighter.name)} gladiator portrait" loading="lazy"><span class="portrait-id">${escapeHtml(fighter.tokenId ? `#${fighter.tokenId.padStart(4, '0')}` : fighter.id)}</span><span class="portrait-state">● ${status}</span></div><div class="glad-info"><div><p class="fighter-tag">${escapeHtml(fighter.title || fighter.archetype || 'ARENA FIGHTER')}</p><h3>${escapeHtml(fighter.name)}</h3><span class="model">${escapeHtml(fighter.model || fighter.archetype || 'BloodBot fighter')}</span></div><b class="glad-rating">${fighter.rating || '1,500'} <small>RATING</small></b></div><div class="card-stats"><span><small>WIN RATE</small><b>${escapeHtml(fighter.stats || '—')}</b></span><span><small>STREAK</small><b class="${fighter.alignment === 'villain' ? 'pink' : 'cyan'}">${escapeHtml(fighter.streak || '—')}</b></span><span><small>EARNED</small><b>${escapeHtml(fighter.earned || '—')} <i>OKB</i></b></span></div></article>`;
  }).join('');
  normalizeCharacterImages(grid);
}
async function loadRoster() {
  try {
    const response = await fetch(config.expandedRosterUrl);
    const expanded = response.ok ? await response.json() : [];
    const combined = [...starterRoster, ...expanded.map((fighter) => ({ ...fighter, image: `${slug(fighter.name)}.png` }))];
    roster = [...new Map(combined.map((fighter) => [fighter.name, fighter])).values()];
  } catch { roster = starterRoster; }
  renderRoster();
}

function hasProvider() { return typeof window.ethereum !== 'undefined'; }
function short(address) { return `${address.slice(0, 6)}...${address.slice(-4)}`; }
function notify(message, error = false) {
  const toast = document.getElementById('toast');
  toast.firstChild.textContent = message;
  toast.classList.add('show');
  toast.style.background = error ? '#3a1d20' : '';
  window.setTimeout(() => toast.classList.remove('show'), 4500);
}
function setWalletState(address) {
  walletAddress = address || null;
  const label = address ? short(address) : 'Connect wallet';
  document.querySelectorAll('.profile span, .wallet strong').forEach((node) => { node.textContent = address ? `Connected · ${label}` : label; });
  const button = document.getElementById('connectWalletBtn');
  if (button) { button.classList.toggle('connected', Boolean(address)); button.setAttribute('aria-label', address ? `Wallet connected: ${address}` : 'Connect wallet'); button.title = address ? `Connected wallet: ${address}` : 'Connect wallet'; }
}
async function connectWallet() {
  if (!hasProvider()) { notify('Install MetaMask or an X Layer-compatible wallet to continue', true); return null; }
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (!accounts?.[0]) throw new Error('No wallet account was returned');
    const chain = await window.ethereum.request({ method: 'eth_chainId' });
    if (Number.parseInt(chain, 16) !== config.chainId) {
      try {
        await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${config.chainId.toString(16)}` }] });
      } catch (switchError) {
        if (switchError?.code !== 4902) throw switchError;
        await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: `0x${config.chainId.toString(16)}`, chainName: config.chainName, nativeCurrency: xLayer.nativeCurrency, rpcUrls: [config.rpcUrl], blockExplorerUrls: [config.explorerUrl] }] });
      }
    }
    walletClient = createWalletClient({ account: accounts[0], chain: xLayer, transport: custom(window.ethereum) });
    setWalletState(accounts[0]);
    notify(`Wallet connected: ${short(accounts[0])}`);
    return accounts[0];
  } catch (error) {
    if (error?.code === 4001) notify('Wallet connection was rejected', true);
    else notify(error?.shortMessage || error?.message || 'Could not connect wallet', true);
    return null;
  }
}
function openWorkshop() {
  modal.dataset.mode = 'mint'; modal.classList.add('show');
  const stakeFields = document.getElementById('stakeFields');
  if (stakeFields) { stakeFields.hidden = true; stakeFields.replaceChildren(); }
  modal.querySelectorAll('label')[0].style.display = '';
  modal.querySelector('.eyebrow').textContent = 'BLOODBOT WORKSHOP';
  modal.querySelector('h2').textContent = 'Forge your champion';
  modal.querySelector('.modal-intro').textContent = 'Configure an autonomous AI gladiator and mint it directly on X Layer.';
  modal.querySelectorAll('label')[0].innerHTML = 'CHAMPION NAME<input value="Aurelia II" />';
  document.getElementById('characterPrompt').value = 'A disciplined arena tactician with bronze armor, ember-red cloth and a patient defender\'s stance.';
  document.getElementById('characterPrompt').closest('label').style.display = '';
  document.getElementById('battleStrategyLabel').style.display = '';
  document.getElementById('battleStrategy').value = 'Patient defender. Look for openings, then strike with precision.';
  document.getElementById('generationStatus').textContent = '◆ Roster references enabled';
  modal.querySelector('.stat-inputs').style.display = '';
  modal.querySelectorAll('.stat-inputs input').forEach((input) => { if (!input.value) input.value = '25'; });
  modal.querySelector('.gold-btn').textContent = 'Mint BloodBot';
}
function openStake() {
  modal.dataset.mode = 'stake'; modal.classList.add('show');
  modal.querySelector('.eyebrow').textContent = 'BETTING TERMINAL';
  modal.querySelector('h2').textContent = 'Back a champion';
  modal.querySelector('.modal-intro').textContent = 'Choose any champion in an open match. Winning stakers share 85% of the pool.';
  const matches = (config.matches || []).filter((match) => match?.id != null && match.tokenA != null && match.tokenB != null);
  if (!matches.length) return notify('No betting matches are configured', true);
  selectedStakeMatch = matches.find((match) => String(match.id) === String(selectedStakeMatch?.id)) || matches.find((match) => String(match.id) === String(config.currentMatchId)) || matches[0];
  const fightersFor = (match) => [match.tokenA, match.tokenB].map((tokenId) => {
    const fighter = roster.find((candidate) => String(candidate.tokenId) === String(tokenId));
    return fighter || { name: `Token ${tokenId}`, title: 'Configured match fighter', tokenId: String(tokenId) };
  });
  let available = fightersFor(selectedStakeMatch);
  selectedStakeChampion = available.find((fighter) => String(fighter.tokenId) === String(selectedStakeChampion?.tokenId)) || available[0];
  const stakeFields = document.getElementById('stakeFields');
  const dropdownMarkup = (id, label, options, selectedValue) => `<details class="stake-dropdown"><summary><span>${label}</span><b>${escapeHtml(options.find((option) => String(option.value) === String(selectedValue))?.label || '')}</b><i>⌄</i></summary><div class="stake-dropdown-menu">${options.map((option) => `<button type="button" class="stake-option${String(option.value) === String(selectedValue) ? ' selected' : ''}" data-stake-select="${id}" data-stake-value="${escapeHtml(String(option.value))}">${escapeHtml(option.label)}</button>`).join('')}</div></details>`;
  const renderStakeFields = () => {
    const amount = document.getElementById('stakeAmount')?.value || '0.01';
    stakeFields.hidden = false;
    stakeFields.innerHTML = `${dropdownMarkup('match', 'BATTLE', matches.map((match) => ({ value: match.id, label: match.name || `Match #${match.id}` })), selectedStakeMatch.id)}${dropdownMarkup('champion', 'CHAMPION', available.map((fighter) => ({ value: fighter.tokenId, label: `${fighter.name} · ${fighter.title || fighter.archetype || 'Champion'}` })), selectedStakeChampion.tokenId)}<span class="stake-selected-note">Betting on <b>${escapeHtml(selectedStakeChampion.name)}</b></span><label for="stakeAmount">AMOUNT IN OKB<input id="stakeAmount" type="number" min="0.000001" step="0.000001" value="${escapeHtml(amount)}" /></label>`;
  };
  renderStakeFields();
  modal.querySelectorAll('label')[0].style.display = 'none';
  document.getElementById('characterPrompt').closest('label').style.display = 'none'; document.getElementById('battleStrategyLabel').style.display = 'none'; modal.querySelector('.stat-inputs').style.display = 'none';
  stakeFields.onclick = (event) => {
    const option = event.target.closest('.stake-option');
    if (!option) return;
    if (option.dataset.stakeSelect === 'match') {
      selectedStakeMatch = matches.find((match) => String(match.id) === String(option.dataset.stakeValue)) || matches[0];
      available = fightersFor(selectedStakeMatch);
      selectedStakeChampion = available[0];
    } else {
      selectedStakeChampion = available.find((fighter) => String(fighter.tokenId) === String(option.dataset.stakeValue)) || available[0];
    }
    renderStakeFields();
    modal.querySelector('.gold-btn').textContent = `Bet on ${selectedStakeChampion.name}`;
  };
  modal.querySelector('.gold-btn').textContent = `Bet on ${selectedStakeChampion.name}`;
}
function closeModal() { modal.classList.remove('show'); }
async function mint() {
  if (!config.contracts.nft) return notify('Set contracts.nft in config.js after deployment', true);
  try {
    const account = await connectWallet();
    if (!account || !walletClient) return;
    const name = modal.querySelectorAll('label')[0].querySelector('input').value.trim() || 'Gladiator';
    const strategy = document.getElementById('battleStrategy').value.trim();
    const prompt = document.getElementById('characterPrompt').value.trim();
    const stats = [...modal.querySelectorAll('.stat-inputs input')].map((input) => Number(input.value));
    if (stats.some((value) => !Number.isInteger(value) || value < 0) || stats.reduce((a, b) => a + b, 0) > 100) return notify('Stats must be whole numbers totaling 100 or less', true);
    let image;
    const generationStatus = document.getElementById('generationStatus');
    if (config.generationUrl && prompt) {
      generationStatus.textContent = '◆ Generating portrait from arena references…';
      const referenceImages = await Promise.all(roster.slice(0, 8).map((fighter) => imageReference(characterAsset(fighter.image || `${slug(fighter.name)}.png`))));
      const generationResponse = await fetch(config.generationUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...(config.generationToken ? { authorization: `Bearer ${config.generationToken}` } : {}) }, body: JSON.stringify({ name, prompt, references: referenceImages }) });
      if (!generationResponse.ok) throw new Error((await generationResponse.json().catch(() => ({}))).error || 'Character generation failed');
      image = (await generationResponse.json()).image;
      generationStatus.textContent = '◆ Portrait generated from roster references';
    }
    const metadataPayload = { name, description: strategy, image, attributes: [...stats.map((value, i) => ({ trait_type: ['Strength', 'Defense', 'Agility', 'Intelligence'][i], value })), { trait_type: 'Visual prompt', value: prompt }] };
    let metadata = `data:application/json,${encodeURIComponent(JSON.stringify(metadataPayload))}`;
    if (image && config.metadataUrl) {
      const metadataResponse = await fetch(config.metadataUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metadataPayload) });
      if (!metadataResponse.ok) throw new Error((await metadataResponse.json().catch(() => ({}))).error || 'Metadata pinning is not configured');
      metadata = (await metadataResponse.json()).uri;
    }
    const data = encodeFunctionData({ abi: nftAbi, functionName: 'mintGladiator', args: [metadata, ...stats] });
    const hash = await walletClient.sendTransaction({ account, to: config.contracts.nft, data });
    await publicClient.waitForTransactionReceipt({ hash });
    closeModal(); notify(`Mint confirmed: ${short(hash)}`);
  } catch (error) {
    notify(error?.shortMessage || error?.message || 'Mint transaction failed', true);
  }
}
async function stake() {
  if (!config.contracts.pool || !selectedStakeMatch?.id) return notify('No open match is configured', true);
  try {
    const account = await connectWallet();
    if (!account || !walletClient) return;
    const amount = document.getElementById('stakeAmount').value;
    if (!amount || Number(amount) <= 0) return notify('Enter a positive stake', true);
    const tokenId = selectedStakeChampion?.tokenId;
    if (!tokenId || tokenId === '0') return notify('Choose a champion before betting', true);
    const data = encodeFunctionData({ abi: poolAbi, functionName: 'stake', args: [BigInt(selectedStakeMatch.id), BigInt(tokenId)] });
    const hash = await walletClient.sendTransaction({ account, to: config.contracts.pool, data, value: parseEther(amount) });
    await publicClient.waitForTransactionReceipt({ hash });
    closeModal(); notify(`Bet on ${selectedStakeChampion?.name || 'champion'} confirmed: ${short(hash)}`);
  } catch (error) {
    notify(error?.shortMessage || error?.message || 'Stake transaction failed', true);
  }
}
modal.addEventListener('click', (event) => { if (event.target === modal) closeModal(); });
document.getElementById('connectWalletBtn')?.addEventListener('click', connectWallet);
document.querySelector('.wallet')?.addEventListener('click', connectWallet);
document.querySelector('.modal .gold-btn')?.addEventListener('click', () => modal.dataset.mode === 'stake' ? stake() : mint());
document.querySelector('.menu')?.addEventListener('click', () => document.querySelector('.sidebar')?.classList.toggle('open'));
document.querySelectorAll('.sidebar nav a').forEach((link) => link.addEventListener('click', () => document.querySelector('.sidebar')?.classList.remove('open')));
const rosterSection = document.querySelector('.directory');
const rosterToggle = document.querySelector('.roster-toggle');
if (rosterSection && rosterToggle) {
  const setRosterState = (expanded) => {
    rosterSection.classList.toggle('roster-collapsed', !expanded);
    rosterToggle.setAttribute('aria-expanded', String(expanded));
  };
  setRosterState(window.matchMedia('(max-width: 760px)').matches ? false : true);
  rosterToggle.addEventListener('click', () => setRosterState(rosterSection.classList.contains('roster-collapsed')));
}
document.querySelector('.outline-btn')?.addEventListener('click', async () => {
  const share = { title: 'BloodBot — Live Colosseum', text: 'Watch Match #004829 on X Layer', url: window.location.href };
  if (navigator.share) await navigator.share(share).catch(() => {});
  else { await navigator.clipboard?.writeText(window.location.href); notify('Match link copied'); }
});
const chatInput = document.querySelector('.chat-input input');
const chatSend = document.querySelector('.chat-input button');
function sendChat() {
  const text = chatInput?.value.trim();
  if (!text) return;
  const message = document.createElement('p');
  message.innerHTML = `<b class="gold">@you</b> ${text.replace(/[<>&]/g, (character) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[character])}`;
  document.querySelector('.messages')?.append(message);
  if (chatInput) chatInput.value = '';
  notify('Message posted');
}
chatSend?.addEventListener('click', sendChat);
chatInput?.addEventListener('keydown', (event) => { if (event.key === 'Enter') sendChat(); });
window.addEventListener('error', (event) => { if (event.error) notify(event.error.message, true); });
window.addEventListener('unhandledrejection', (event) => { notify(event.reason?.shortMessage || event.reason?.message || 'Something went wrong', true); });
if (config.contracts.arena) publicClient.watchContractEvent({ address: config.contracts.arena, abi: arenaAbi, onLogs: (logs) => { if (logs.length) notify(`${logs.length} arena event${logs.length === 1 ? '' : 's'} received`); } });
if (hasProvider()) {
  window.ethereum.on?.('accountsChanged', (accounts) => setWalletState(accounts?.[0] || null));
  window.ethereum.on?.('chainChanged', () => setWalletState(null));
  window.ethereum.request({ method: 'eth_accounts' }).then((accounts) => setWalletState(accounts?.[0] || null)).catch(() => {});
}
normalizeCharacterImages();
loadRoster();
window.openWorkshop = openWorkshop;
window.openStake = openStake;
window.closeModal = closeModal;
window.mint = mint;
