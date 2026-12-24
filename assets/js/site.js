(() => {
	'use strict';

	const screen = document.getElementById('hero-phone-screen');
	const albumPill = document.getElementById('hero-album-pill');
	const albumLabel = document.getElementById('hero-album-label');
	const shutterButton = document.getElementById('hero-shutter');
	const shutterArt = document.getElementById('hero-shutter-art');
	const flashOverlay = document.getElementById('hero-flash');
	const toast = document.getElementById('hero-toast');
	const themeButtons = document.querySelectorAll('.theme-chip');

	if (!screen || !shutterButton || !shutterArt) {
		return;
	}

	const albums = ['Morning Walk', 'Tokyo Trip', 'Coffee Spots', 'Garden'];
	let albumIndex = 0;
	let toastTimer = null;

	const shutterMarkup = {
		classic: `
			<svg viewBox="0 0 64 64" aria-hidden="true">
				<circle cx="32" cy="32" r="29" fill="none" stroke="#FFFFFF" stroke-width="3.5" />
				<circle cx="32" cy="32" r="22" fill="#FFFFFF" />
				<circle cx="32" cy="32" r="5" fill="#242A25" />
			</svg>
		`,
		flower: `
			<svg viewBox="0 0 64 64" aria-hidden="true">
				<g fill="#F7A8B8" stroke="#FFFFFF" stroke-width="2">
					<circle cx="32" cy="16" r="10.5" />
					<circle cx="47" cy="27" r="10.5" />
					<circle cx="41" cy="45" r="10.5" />
					<circle cx="23" cy="45" r="10.5" />
					<circle cx="17" cy="27" r="10.5" />
				</g>
				<circle cx="32" cy="32" r="11" fill="#FFE082" stroke="#FFFFFF" stroke-width="2" />
			</svg>
		`,
		bee: '<img src="assets/img/bee-shutter.svg" alt="" width="64" height="64" />',
		heart: `
			<svg viewBox="0 0 64 64" aria-hidden="true">
				<path d="M32 53.5C30.8 52.5 11 38.6 11 24.4 11 16.5 17.1 11 24.1 11c4.1 0 7.1 2.1 7.9 4.5.8-2.4 3.8-4.5 7.9-4.5C46.9 11 53 16.5 53 24.4 53 38.6 33.2 52.5 32 53.5Z" fill="#C4B5FD" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round" />
			</svg>
		`,
	};

	const themes = {
		classic: {
			btnBg: 'rgba(0, 0, 0, 0.54)',
			btnFg: '#FFFFFF',
			btnBorder: 'rgba(255, 255, 255, 0.22)',
			borderWidth: '1px',
			btnRadius: '24px',
			reticle: '#FFE58A',
			grid: 'rgba(255, 255, 255, 0.24)',
			live: '#FFD95A',
			scrim: 'rgba(0, 0, 0, 0.78)',
			shutter: 'classic',
		},
		bloom: {
			btnBg: 'rgba(43, 68, 55, 0.85)',
			btnFg: '#F9F6F0',
			btnBorder: 'rgba(247, 168, 184, 0.65)',
			borderWidth: '1.5px',
			btnRadius: '24px',
			reticle: '#F7A8B8',
			grid: 'rgba(255, 243, 246, 0.26)',
			live: '#FFD166',
			scrim: 'rgba(24, 38, 31, 0.82)',
			shutter: 'flower',
		},
		honeybee: {
			btnBg: 'rgba(58, 43, 28, 0.86)',
			btnFg: '#FFF8E7',
			btnBorder: 'rgba(249, 199, 79, 0.65)',
			borderWidth: '1.5px',
			btnRadius: '28px',
			reticle: '#F9C74F',
			grid: 'rgba(255, 244, 204, 0.26)',
			live: '#F9C74F',
			scrim: 'rgba(30, 22, 15, 0.85)',
			shutter: 'bee',
		},
		midnight: {
			btnBg: 'rgba(43, 36, 68, 0.86)',
			btnFg: '#F4F1FF',
			btnBorder: 'rgba(196, 181, 253, 0.65)',
			borderWidth: '1.5px',
			btnRadius: '16px',
			reticle: '#A7F3D0',
			grid: 'rgba(237, 233, 254, 0.24)',
			live: '#FDE68A',
			scrim: 'rgba(22, 18, 36, 0.85)',
			shutter: 'heart',
		},
	};

	function showToast(message) {
		if (!toast) {
			return;
		}
		toast.textContent = message;
		toast.classList.add('is-visible');
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => {
			toast.classList.remove('is-visible');
		}, 1800);
	}

	function applyTheme(key) {
		const theme = themes[key] || themes.classic;
		screen.style.setProperty('--vf-btn-bg', theme.btnBg);
		screen.style.setProperty('--vf-btn-fg', theme.btnFg);
		screen.style.setProperty('--vf-btn-border', theme.btnBorder);
		screen.style.setProperty('--vf-border-width', theme.borderWidth);
		screen.style.setProperty('--vf-btn-radius', theme.btnRadius);
		screen.style.setProperty('--vf-reticle', theme.reticle);
		screen.style.setProperty('--vf-grid', theme.grid);
		screen.style.setProperty('--vf-live', theme.live);
		screen.style.setProperty('--vf-scrim', theme.scrim);
		shutterArt.innerHTML = shutterMarkup[theme.shutter];

		themeButtons.forEach((btn) => {
			btn.setAttribute('aria-pressed', btn.dataset.theme === key ? 'true' : 'false');
		});
	}

	themeButtons.forEach((button) => {
		button.addEventListener('click', () => {
			applyTheme(button.dataset.theme);
		});
	});

	if (albumPill && albumLabel) {
		albumPill.addEventListener('click', () => {
			albumIndex = (albumIndex + 1) % albums.length;
			albumLabel.textContent = albums[albumIndex];
			showToast(`Destination: ${albums[albumIndex]}`);
		});
	}

	shutterButton.addEventListener('click', () => {
		shutterButton.classList.add('is-pressed');
		if (flashOverlay) {
			flashOverlay.classList.add('is-flashing');
		}
		window.setTimeout(() => {
			shutterButton.classList.remove('is-pressed');
			if (flashOverlay) {
				flashOverlay.classList.remove('is-flashing');
			}
		}, 130);
		const currentAlbum = albumLabel ? albumLabel.textContent : 'Photos';
		showToast(`Saved to ${currentAlbum}`);
	});

	applyTheme('honeybee');
})();
