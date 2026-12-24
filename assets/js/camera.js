(() => {
	'use strict';

	const video = document.getElementById('camera-preview');
	const viewfinder = document.querySelector('.viewfinder');
	const placeholder = document.getElementById('camera-placeholder');
	const startButton = document.getElementById('start-camera');
	const switchButton = document.getElementById('switch-camera');
	const captureButton = document.getElementById('capture-photo');
	const stopButton = document.getElementById('stop-camera');
	const cameraStatus = document.getElementById('camera-status');
	const liveIndicator = document.getElementById('live-indicator');
	const photoGrid = document.getElementById('photo-grid');
	const photoCount = document.getElementById('photo-count');
	const emptyGallery = document.getElementById('empty-gallery');
	const albumSelect = document.getElementById('album-select');
	const createAlbumButton = document.getElementById('create-album');
	const renameAlbumButton = document.getElementById('rename-album');
	const deleteAlbumButton = document.getElementById('delete-album');
	const exportAlbumButton = document.getElementById('export-album');
	const exportAllButton = document.getElementById('export-all');
	const albumDialog = document.getElementById('album-dialog');
	const albumForm = document.getElementById('album-form');
	const albumNameInput = document.getElementById('album-name');
	const albumDialogTitle = document.getElementById('album-dialog-title');
	const saveAlbumButton = document.getElementById('save-album');
	const cancelAlbumButton = document.getElementById('cancel-album');
	const albumDialogError = document.getElementById('album-dialog-error');
	const exposureControl = document.getElementById('exposure-control');
	const exposureSlider = document.getElementById('exposure-slider');
	const exposureValue = document.getElementById('exposure-value');
	const focusControl = document.getElementById('focus-control');
	const focusSlider = document.getElementById('focus-slider');
	const focusValue = document.getElementById('focus-value');
	const focusHint = document.getElementById('focus-hint');

	// Keep these browser storage keys stable so existing web albums survive rebranding.
	const databaseName = 'little-moments';
	const databaseVersion = 1;
	const selectedAlbumKey = 'little-moments-selected-album';
	let database;
	let albums = [];
	let selectedAlbumId = '';
	let albumDialogMode = 'create';
	let activeStream = null;
	let cameraRequest = 0;
	let facingMode = 'environment';
	let currentPhotos = [];
	const photoUrls = new Map();
	const photoBlobUrls = new Set();

	function setStatus(message) {
		cameraStatus.textContent = message;
	}

	function openDatabase() {
		return new Promise((resolve, reject) => {
			const request = indexedDB.open(databaseName, databaseVersion);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains('albums')) {
					db.createObjectStore('albums', { keyPath: 'id' });
				}
				if (!db.objectStoreNames.contains('photos')) {
					const photos = db.createObjectStore('photos', { keyPath: 'id' });
					photos.createIndex('albumId', 'albumId', { unique: false });
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error || new Error('Could not open local photo storage.'));
			request.onblocked = () => reject(new Error('Photo storage is busy in another open tab. Close that tab and try again.'));
		});
	}

	function readAll(storeName) {
		return new Promise((resolve, reject) => {
			const transaction = database.transaction(storeName, 'readonly');
			const request = transaction.objectStore(storeName).getAll();
			let result;
			request.onsuccess = () => { result = request.result; };
			request.onerror = () => reject(request.error || new Error('Could not read the photo library.'));
			transaction.oncomplete = () => resolve(result);
			transaction.onerror = () => reject(transaction.error || new Error('Could not read the photo library.'));
			transaction.onabort = () => reject(transaction.error || new Error('Reading the photo library was interrupted.'));
		});
	}

	function getPhotos(albumId) {
		return new Promise((resolve, reject) => {
			const transaction = database.transaction('photos', 'readonly');
			const request = transaction.objectStore('photos').index('albumId').getAll(albumId);
			let result;
			request.onsuccess = () => { result = request.result; };
			request.onerror = () => reject(request.error || new Error('Could not load this album.'));
			transaction.oncomplete = () => resolve(result);
			transaction.onerror = () => reject(transaction.error || new Error('Could not load this album.'));
			transaction.onabort = () => reject(transaction.error || new Error('Loading this album was interrupted.'));
		});
	}

	function writeTransaction(storeNames, operation) {
		return new Promise((resolve, reject) => {
			const transaction = database.transaction(storeNames, 'readwrite');
			try {
				operation(transaction);
			} catch (error) {
				transaction.abort();
				reject(error);
				return;
			}
			transaction.oncomplete = resolve;
			transaction.onerror = () => reject(transaction.error || new Error('Could not save your changes.'));
			transaction.onabort = () => reject(transaction.error || new Error('Saving your changes was interrupted.'));
		});
	}

	async function createAlbum(name) {
		const album = {
			id: crypto.randomUUID(),
			name,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString()
		};
		await writeTransaction(['albums'], (transaction) => {
			transaction.objectStore('albums').add(album);
		});
		return album;
	}

	async function renameAlbum(album, name) {
		await writeTransaction(['albums'], (transaction) => {
			transaction.objectStore('albums').put({ ...album, name, updatedAt: new Date().toISOString() });
		});
	}

	async function savePhoto(photo, album) {
		await writeTransaction(['albums', 'photos'], (transaction) => {
			transaction.objectStore('photos').add(photo);
			transaction.objectStore('albums').put({ ...album, updatedAt: photo.capturedAt });
		});
	}

	async function deletePhoto(photo) {
		await writeTransaction(['photos'], (transaction) => {
			transaction.objectStore('photos').delete(photo.id);
		});
	}

	async function deleteAlbum(album, photos) {
		await writeTransaction(['albums', 'photos'], (transaction) => {
			const photoStore = transaction.objectStore('photos');
			photos.forEach((photo) => photoStore.delete(photo.id));
			transaction.objectStore('albums').delete(album.id);
		});
	}

	function getSelectedAlbum() {
		return albums.find((album) => album.id === selectedAlbumId) || null;
	}

	function updateAlbumControls() {
		const hasAlbum = Boolean(getSelectedAlbum());
		albumSelect.disabled = albums.length === 0;
		renameAlbumButton.disabled = !hasAlbum;
		deleteAlbumButton.disabled = !hasAlbum;
		captureButton.disabled = !activeStream || !hasAlbum || video.videoWidth === 0;
	}

	function updatePhotoCount() {
		const count = currentPhotos.length;
		photoCount.textContent = `(${count})`;
		emptyGallery.hidden = count > 0;
		exportAlbumButton.disabled = count === 0;
		exportAllButton.disabled = !albums.some((album) => album.photoCount > 0);
	}

	function clearPhotoUrls() {
		photoUrls.forEach((url) => URL.revokeObjectURL(url));
		photoUrls.clear();
	}

	function formatCaptureDate(value) {
		return new Date(value).toLocaleString([], {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	function makePhotoCard(photo) {
		const url = URL.createObjectURL(photo.blob);
		photoUrls.set(photo.id, url);

		const card = document.createElement('article');
		card.className = 'photo-card';

		const image = document.createElement('img');
		image.src = url;
		image.alt = `Snapshot taken ${new Date(photo.capturedAt).toLocaleString()}`;
		image.width = photo.width;
		image.height = photo.height;

		const details = document.createElement('div');
		details.className = 'photo-details';

		const time = document.createElement('time');
		time.dateTime = photo.capturedAt;
		time.textContent = formatCaptureDate(photo.capturedAt);

		const actions = document.createElement('div');
		actions.className = 'photo-actions';

		const download = document.createElement('a');
		download.href = url;
		download.download = photo.fileName;
		download.textContent = 'Download';

		const remove = document.createElement('button');
		remove.type = 'button';
		remove.textContent = 'Remove';
		remove.setAttribute('aria-label', `Remove snapshot taken ${new Date(photo.capturedAt).toLocaleString()}`);
		remove.addEventListener('click', async () => {
			if (!window.confirm('Remove this photo from PreSort? Any copy already exported to your phone will stay there.')) {
				return;
			}
			remove.disabled = true;
			try {
				await deletePhoto(photo);
				await refreshLibrary();
				setStatus('Photo removed from this album. Exported copies are unchanged.');
			} catch (error) {
				remove.disabled = false;
				setStatus(`Could not remove photo: ${error.message}`);
			}
		});

		actions.append(download, remove);
		details.append(time, actions);
		card.append(image, details);
		return card;
	}

	async function refreshLibrary() {
		const savedAlbums = await readAll('albums');
		const savedPhotos = await readAll('photos');
		const counts = new Map();
		savedPhotos.forEach((photo) => counts.set(photo.albumId, (counts.get(photo.albumId) || 0) + 1));
		albums = savedAlbums
			.map((album) => ({ ...album, photoCount: counts.get(album.id) || 0 }))
			.sort((left, right) => left.name.localeCompare(right.name));

		if (!albums.some((album) => album.id === selectedAlbumId)) {
			const preferredId = localStorage.getItem(selectedAlbumKey);
			selectedAlbumId = albums.some((album) => album.id === preferredId)
				? preferredId
				: albums[0]?.id || '';
		}
		if (selectedAlbumId) {
			localStorage.setItem(selectedAlbumKey, selectedAlbumId);
		} else {
			localStorage.removeItem(selectedAlbumKey);
		}

		albumSelect.replaceChildren();
		if (albums.length === 0) {
			const option = document.createElement('option');
			option.value = '';
			option.textContent = 'Create an album to get started';
			albumSelect.append(option);
			albumSelect.disabled = true;
		} else {
			albums.forEach((album) => {
				const option = document.createElement('option');
				option.value = album.id;
				option.textContent = `${album.name} (${album.photoCount})`;
				albumSelect.append(option);
			});
			albumSelect.value = selectedAlbumId;
			albumSelect.disabled = false;
		}

		clearPhotoUrls();
		currentPhotos = selectedAlbumId
			? (await getPhotos(selectedAlbumId)).sort((left, right) => right.capturedAt.localeCompare(left.capturedAt))
			: [];
		photoGrid.replaceChildren(...currentPhotos.map(makePhotoCard));
		updateAlbumControls();
		updatePhotoCount();
	}

	function openAlbumDialog(mode) {
		albumDialogMode = mode;
		albumForm.reset();
		albumDialogError.hidden = true;
		albumDialogError.textContent = '';
		const album = getSelectedAlbum();
		const renaming = mode === 'rename' && album;
		albumDialogTitle.textContent = renaming ? 'Rename album' : 'Create an album';
		saveAlbumButton.textContent = renaming ? 'Save changes' : 'Create album';
		albumNameInput.value = renaming ? album.name : '';
		albumDialog.showModal();
		albumNameInput.focus();
	}

	async function submitAlbumForm(event) {
		event.preventDefault();
		const name = albumNameInput.value.trim();
		if (!name) {
			showAlbumDialogError('Enter an album name.');
			return;
		}

		const existing = albums.find((album) => album.name.localeCompare(name, undefined, { sensitivity: 'base' }) === 0);
		const current = getSelectedAlbum();
		if (existing && !(albumDialogMode === 'rename' && existing.id === current?.id)) {
			if (albumDialogMode === 'create') {
				selectedAlbumId = existing.id;
				localStorage.setItem(selectedAlbumKey, selectedAlbumId);
				try {
					await refreshLibrary();
					albumDialog.close();
					setStatus(`Selected existing album “${existing.name}”.`);
				} catch (error) {
					showAlbumDialogError(`Could not open album: ${error.message}`);
				}
			} else {
				showAlbumDialogError('An album with that name already exists. Choose the existing album or use a different name.');
			}
			return;
		}

		try {
			if (albumDialogMode === 'rename' && current) {
				await renameAlbum(current, name);
				setStatus(`Album renamed to “${name}”.`);
			} else {
				const album = await createAlbum(name);
				selectedAlbumId = album.id;
				localStorage.setItem(selectedAlbumKey, selectedAlbumId);
				setStatus(`Album “${name}” created and selected.`);
			}
			albumDialog.close();
			await refreshLibrary();
		} catch (error) {
			showAlbumDialogError(`Could not save album: ${error.message}`);
		}
	}

	function showAlbumDialogError(message) {
		albumDialogError.textContent = message;
		albumDialogError.hidden = false;
	}

	async function removeSelectedAlbum() {
		const album = getSelectedAlbum();
		if (!album) {
			return;
		}
		const message = album.photoCount > 0
			? `Delete “${album.name}” and its ${album.photoCount} in-app photo${album.photoCount === 1 ? '' : 's'}? Exported copies will stay on your phone.`
			: `Delete the empty album “${album.name}”?`;
		if (!window.confirm(message)) {
			return;
		}
		try {
			await deleteAlbum(album, await getPhotos(album.id));
			selectedAlbumId = '';
			await refreshLibrary();
			setStatus(`Album “${album.name}” deleted. Exported copies are unchanged.`);
		} catch (error) {
			setStatus(`Could not delete album: ${error.message}`);
		}
	}

	function cameraErrorMessage(error) {
		switch (error.name) {
			case 'NotAllowedError':
			case 'PermissionDeniedError':
			case 'SecurityError':
				return 'Camera access was denied. Allow it in your browser settings, then try again.';
			case 'NotFoundError':
			case 'DevicesNotFoundError':
				return 'No camera was found. Connect a camera and try again.';
			case 'NotReadableError':
			case 'TrackStartError':
				return 'Your camera may be in use by another app. Close it there and try again.';
			case 'OverconstrainedError':
				return 'That camera is unavailable. Try switching cameras or reconnecting your device.';
			default:
				return 'The camera could not start. Check your camera connection and try again.';
		}
	}

	function cameraTrack() {
		return activeStream?.getVideoTracks()[0] || null;
	}

	function capabilityRange(capabilities, name) {
		const value = capabilities?.[name];
		if (!value || typeof value !== 'object' || !Number.isFinite(value.min) || !Number.isFinite(value.max)) {
			return null;
		}
		return {
			min: value.min,
			max: value.max,
			step: Number.isFinite(value.step) && value.step > 0 ? value.step : 0.1
		};
	}

	function setRangeInput(input, output, range, currentValue, digits) {
		input.min = String(range.min);
		input.max = String(range.max);
		input.step = String(range.step);
		const initialValue = Number.isFinite(currentValue)
			? Math.min(range.max, Math.max(range.min, currentValue))
			: (range.min + range.max) / 2;
		input.value = String(initialValue);
		input.disabled = false;
		output.value = initialValue.toFixed(digits);
		output.textContent = output.value;
	}

	function updateCameraControls() {
		const track = cameraTrack();
		const capabilities = track?.getCapabilities?.();
		const settings = track?.getSettings?.() || {};

		const exposureRange = capabilityRange(capabilities, 'exposureCompensation');
		exposureControl.hidden = !exposureRange;
		exposureSlider.disabled = !exposureRange;
		if (exposureRange) {
			setRangeInput(exposureSlider, exposureValue, exposureRange, settings.exposureCompensation, 1);
		}

		const focusRange = capabilityRange(capabilities, 'focusDistance');
		focusControl.hidden = !focusRange;
		focusSlider.disabled = !focusRange;
		if (focusRange) {
			setRangeInput(focusSlider, focusValue, focusRange, settings.focusDistance, 2);
		}

		const focusModes = capabilities?.focusMode || [];
		const supportsFocusPoint = Boolean(capabilities?.pointsOfInterest?.length)
			|| focusModes.includes('single-shot');
		focusHint.hidden = !track || !supportsFocusPoint;
	}

	function resetPreview() {
		video.srcObject = null;
		video.hidden = true;
		video.classList.remove('is-selfie');
		viewfinder.classList.remove('is-ready');
		placeholder.hidden = false;
		liveIndicator.hidden = true;
		startButton.hidden = false;
		startButton.disabled = false;
		switchButton.hidden = true;
		stopButton.hidden = true;
		exposureControl.hidden = true;
		exposureSlider.disabled = true;
		focusControl.hidden = true;
		focusSlider.disabled = true;
		focusHint.hidden = true;
		updateAlbumControls();
	}

	async function startCamera() {
		const request = ++cameraRequest;
		startButton.disabled = true;
		captureButton.disabled = true;
		setStatus('Waiting for camera access…');

		if (activeStream) {
			activeStream.getTracks().forEach((track) => track.stop());
			activeStream = null;
		}
		video.srcObject = null;
		video.hidden = true;
		placeholder.hidden = false;
		liveIndicator.hidden = true;

		if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
			startButton.disabled = false;
			setStatus(window.isSecureContext
				? 'Camera access is not available in this browser.'
				: 'Camera access requires a secure page. Open this app on HTTPS or localhost.');
			return;
		}

		let stream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: false,
				video: { facingMode: { ideal: facingMode } }
			});

			if (request !== cameraRequest) {
				stream.getTracks().forEach((track) => track.stop());
				return;
			}

			activeStream = stream;
			stream.getVideoTracks().forEach((track) => {
				track.addEventListener('ended', () => {
					if (activeStream !== stream) {
						return;
					}
					activeStream = null;
					cameraRequest += 1;
					resetPreview();
					setStatus('Camera connection ended. Turn it on to try again.');
				}, { once: true });
			});
			video.classList.toggle('is-selfie', facingMode === 'user');
			video.srcObject = stream;
			await video.play();

			if (request !== cameraRequest) {
				stream.getTracks().forEach((track) => track.stop());
				return;
			}

			video.hidden = false;
			placeholder.hidden = true;
			viewfinder.classList.add('is-ready');
			liveIndicator.hidden = false;
			startButton.hidden = true;
			startButton.disabled = false;
			switchButton.hidden = false;
			stopButton.hidden = false;
			updateCameraControls();
			updateAlbumControls();
			if (!selectedAlbumId) {
				setStatus('Create an album and select it before taking a photo.');
			} else {
				setStatus(video.videoWidth === 0
					? 'Camera connected. Waiting for the preview…'
					: 'Camera is ready. Tap the preview to focus where supported.');
			}
		} catch (error) {
			if (stream) {
				stream.getTracks().forEach((track) => track.stop());
			}
			if (request !== cameraRequest) {
				return;
			}
			activeStream = null;
			resetPreview();
			setStatus(cameraErrorMessage(error));
		}
	}

	function stopCamera() {
		cameraRequest += 1;
		if (activeStream) {
			activeStream.getTracks().forEach((track) => track.stop());
			activeStream = null;
		}
		resetPreview();
		setStatus('Your camera is off.');
	}

	async function applyConstraint(constraint, label) {
		const track = cameraTrack();
		if (!track) {
			return;
		}
		try {
			await track.applyConstraints({ advanced: [constraint] });
		} catch (error) {
			setStatus(`${label} could not be adjusted on this camera.`);
		}
	}

	function updateExposureLabel() {
		const value = Number(exposureSlider.value);
		const formatted = `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
		exposureValue.value = formatted;
		exposureValue.textContent = formatted;
	}

	function updateFocusLabel() {
		const formatted = Number(focusSlider.value).toFixed(2);
		focusValue.value = formatted;
		focusValue.textContent = formatted;
	}

	function showFocusIndicator(event) {
		const rect = viewfinder.getBoundingClientRect();
		const indicator = document.createElement('span');
		indicator.className = 'focus-indicator';
		indicator.setAttribute('aria-hidden', 'true');
		indicator.style.left = `${event.clientX - rect.left}px`;
		indicator.style.top = `${event.clientY - rect.top}px`;
		viewfinder.querySelector('.focus-indicator')?.remove();
		viewfinder.append(indicator);
		window.setTimeout(() => indicator.remove(), 1000);
	}

	async function focusAtPreviewPoint(event) {
		if (!activeStream || event.target.closest('button, a')) {
			return;
		}
		const track = cameraTrack();
		const capabilities = track?.getCapabilities?.();
		const supportsPointFocus = Array.isArray(capabilities?.pointsOfInterest)
			|| (capabilities?.focusMode || []).includes('single-shot');
		if (!supportsPointFocus) {
			return;
		}
		const rect = viewfinder.getBoundingClientRect();
		const frameRatio = video.videoWidth / video.videoHeight;
		const viewRatio = rect.width / rect.height;
		const displayWidth = frameRatio > viewRatio ? rect.height * frameRatio : rect.width;
		const displayHeight = frameRatio > viewRatio ? rect.height : rect.width / frameRatio;
		let x = (event.clientX - rect.left + (displayWidth - rect.width) / 2) / displayWidth;
		let y = (event.clientY - rect.top + (displayHeight - rect.height) / 2) / displayHeight;
		x = Math.min(1, Math.max(0, x));
		y = Math.min(1, Math.max(0, y));
		if (facingMode === 'user') {
			x = 1 - x;
		}
		showFocusIndicator(event);
		const point = { x, y };
		try {
			await track.applyConstraints({
				advanced: [{ focusMode: 'single-shot', pointsOfInterest: [point] }]
			});
			setStatus('Focused on the selected point.');
		} catch (error) {
			try {
				await track.applyConstraints({ advanced: [{ pointsOfInterest: [point] }] });
				setStatus('Focused on the selected point.');
			} catch (fallbackError) {
				setStatus('Tap-to-focus is unavailable on this camera.');
			}
		}
	}

	function makeFileName(photo, index) {
		const date = new Date(photo.capturedAt).toISOString().replace(/[:.]/g, '-');
		return `photo-${String(index + 1).padStart(3, '0')}-${date}.jpg`;
	}

	function safeFolderName(name) {
		return name.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\.+$/g, '') || 'Album';
	}

	function crc32(bytes) {
		let crc = 0xffffffff;
		for (let index = 0; index < bytes.length; index += 1) {
			crc ^= bytes[index];
			for (let bit = 0; bit < 8; bit += 1) {
				crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
			}
		}
		return (crc ^ 0xffffffff) >>> 0;
	}

	function zipTimestamp(value) {
		const date = new Date(value);
		const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
		const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
		return { time, day };
	}

	function zipRecord(size, writeFields) {
		const bytes = new Uint8Array(size);
		writeFields(new DataView(bytes.buffer));
		return bytes;
	}

	async function createZip(entries) {
		if (entries.length > 0xffff) {
			throw new Error('This album contains too many photos for a single ZIP archive.');
		}
		const encoder = new TextEncoder();
		const localParts = [];
		const centralParts = [];
		let localOffset = 0;
		let centralSize = 0;

		for (const entry of entries) {
			const name = encoder.encode(entry.name);
			const data = new Uint8Array(await entry.blob.arrayBuffer());
			if (data.length > 0xffffffff || localOffset > 0xffffffff) {
				throw new Error('This album is too large for a single ZIP archive.');
			}
			const checksum = crc32(data);
			const { time, day } = zipTimestamp(entry.date);
			const localHeader = zipRecord(30 + name.length, (view) => {
				view.setUint32(0, 0x04034b50, true);
				view.setUint16(4, 20, true);
				view.setUint16(6, 0x0800, true);
				view.setUint16(8, 0, true);
				view.setUint16(10, time, true);
				view.setUint16(12, day, true);
				view.setUint32(14, checksum, true);
				view.setUint32(18, data.length, true);
				view.setUint32(22, data.length, true);
				view.setUint16(26, name.length, true);
				view.setUint16(28, 0, true);
				new Uint8Array(view.buffer).set(name, 30);
			});
			const centralHeader = zipRecord(46 + name.length, (view) => {
				view.setUint32(0, 0x02014b50, true);
				view.setUint16(4, 20, true);
				view.setUint16(6, 20, true);
				view.setUint16(8, 0x0800, true);
				view.setUint16(10, 0, true);
				view.setUint16(12, time, true);
				view.setUint16(14, day, true);
				view.setUint32(16, checksum, true);
				view.setUint32(20, data.length, true);
				view.setUint32(24, data.length, true);
				view.setUint16(28, name.length, true);
				view.setUint16(30, 0, true);
				view.setUint16(32, 0, true);
				view.setUint16(34, 0, true);
				view.setUint16(36, 0, true);
				view.setUint32(38, 0, true);
				view.setUint32(42, localOffset, true);
				new Uint8Array(view.buffer).set(name, 46);
			});
			localParts.push(localHeader, data);
			centralParts.push(centralHeader);
			localOffset += localHeader.length + data.length;
			centralSize += centralHeader.length;
			if (localOffset > 0xffffffff || centralSize > 0xffffffff) {
				throw new Error('This album is too large for a single ZIP archive.');
			}
		}

		const endRecord = zipRecord(22, (view) => {
			view.setUint32(0, 0x06054b50, true);
			view.setUint16(4, 0, true);
			view.setUint16(6, 0, true);
			view.setUint16(8, entries.length, true);
			view.setUint16(10, entries.length, true);
			view.setUint32(12, centralSize, true);
			view.setUint32(16, localOffset, true);
			view.setUint16(20, 0, true);
		});
		return new Blob([...localParts, ...centralParts, endRecord], { type: 'application/zip' });
	}

	async function exportAlbums(selectedAlbums) {
		const exportItems = [];
		for (const album of selectedAlbums) {
			const photos = (await getPhotos(album.id)).sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
			photos.forEach((photo, index) => {
				exportItems.push({
					name: `${safeFolderName(album.name)}/${makeFileName(photo, index)}`,
					blob: photo.blob,
					date: photo.capturedAt
				});
			});
		}

		if (exportItems.length === 0) {
			setStatus('There are no photos to export yet.');
			return;
		}

		exportAlbumButton.disabled = true;
		exportAllButton.disabled = true;
		setStatus(`Preparing ${exportItems.length} photo${exportItems.length === 1 ? '' : 's'} for export…`);
		try {
			const archive = await createZip(exportItems);
			const url = URL.createObjectURL(archive);
			photoBlobUrls.add(url);
			const link = document.createElement('a');
			link.href = url;
			link.download = `${selectedAlbums.length === 1 ? safeFolderName(selectedAlbums[0].name) : 'presort-albums'}.zip`;
			link.click();
			window.setTimeout(() => {
				URL.revokeObjectURL(url);
				photoBlobUrls.delete(url);
			}, 60000);
			setStatus('Album archive downloaded. In this web prototype, add it to Photos or Gallery manually. Native named-album export is planned for the mobile app.');
		} catch (error) {
			setStatus(`Could not export album: ${error.message}`);
		} finally {
			updatePhotoCount();
		}
	}

	async function capturePhoto() {
		const album = getSelectedAlbum();
		if (!activeStream || video.videoWidth === 0 || video.videoHeight === 0) {
			setStatus('Wait for the camera preview before taking a photo.');
			return;
		}
		if (!album) {
			setStatus('Create and select an album before taking a photo.');
			return;
		}

		captureButton.disabled = true;
		const canvas = document.createElement('canvas');
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;

		try {
			const context = canvas.getContext('2d');
			if (!context) {
				throw new Error('Canvas is unavailable.');
			}
			if (facingMode === 'user') {
				context.translate(canvas.width, 0);
				context.scale(-1, 1);
			}
			context.drawImage(video, 0, 0, canvas.width, canvas.height);

			const blob = await new Promise((resolve, reject) => {
				canvas.toBlob((result) => {
					if (result) {
						resolve(result);
					} else {
						reject(new Error('The photo could not be encoded.'));
					}
				}, 'image/jpeg', 0.92);
			});
			const capturedAt = new Date().toISOString();
			const photoId = crypto.randomUUID();
			await savePhoto({
				id: photoId,
				albumId: album.id,
				blob,
				fileName: `presort-${capturedAt.replace(/[:.]/g, '-')}.jpg`,
				capturedAt,
				width: canvas.width,
				height: canvas.height
			}, album);
			await refreshLibrary();
			setStatus(`Photo saved to “${album.name}”.`);
		} catch (error) {
			setStatus(error.name === 'QuotaExceededError'
				? 'This device is low on storage. Export or remove some photos, then try again.'
				: `Could not save photo: ${error.message}`);
		} finally {
			updateAlbumControls();
		}
	}

	albumSelect.addEventListener('change', async () => {
		selectedAlbumId = albumSelect.value;
		if (selectedAlbumId) {
			localStorage.setItem(selectedAlbumKey, selectedAlbumId);
		}
		try {
			await refreshLibrary();
			const album = getSelectedAlbum();
			setStatus(album ? `New photos will be saved to “${album.name}”.` : 'Create an album before taking a photo.');
		} catch (error) {
			setStatus(`Could not open album: ${error.message}`);
		}
	});
	createAlbumButton.addEventListener('click', () => openAlbumDialog('create'));
	renameAlbumButton.addEventListener('click', () => openAlbumDialog('rename'));
	deleteAlbumButton.addEventListener('click', removeSelectedAlbum);
	albumForm.addEventListener('submit', submitAlbumForm);
	cancelAlbumButton.addEventListener('click', () => albumDialog.close());
	startButton.addEventListener('click', startCamera);
	switchButton.addEventListener('click', () => {
		facingMode = facingMode === 'user' ? 'environment' : 'user';
		startCamera();
	});
	captureButton.addEventListener('click', capturePhoto);
	stopButton.addEventListener('click', () => {
		if (activeStream) {
			activeStream.getTracks().forEach((track) => track.stop());
			activeStream = null;
		}
		cameraRequest += 1;
		resetPreview();
		setStatus('Your camera is off.');
	});
	exposureSlider.addEventListener('input', updateExposureLabel);
	exposureSlider.addEventListener('change', () => {
		void applyConstraint({ exposureCompensation: Number(exposureSlider.value) }, 'Exposure');
	});
	focusSlider.addEventListener('input', updateFocusLabel);
	focusSlider.addEventListener('change', () => {
		void applyConstraint({
			focusMode: 'manual',
			focusDistance: Number(focusSlider.value)
		}, 'Focus');
	});
	viewfinder.addEventListener('click', (event) => {
		void focusAtPreviewPoint(event);
	});
	exportAlbumButton.addEventListener('click', () => {
		const album = getSelectedAlbum();
		if (album) {
			void exportAlbums([album]);
		}
	});
	exportAllButton.addEventListener('click', () => {
		void exportAlbums(albums.filter((album) => album.photoCount > 0));
	});
	video.addEventListener('loadedmetadata', () => {
		if (activeStream && video.videoWidth > 0) {
			updateAlbumControls();
			setStatus(selectedAlbumId
				? 'Camera is ready. Tap the preview to focus where supported.'
				: 'Create an album and select it before taking a photo.');
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (document.hidden && activeStream) {
			activeStream.getTracks().forEach((track) => track.stop());
			activeStream = null;
			cameraRequest += 1;
			resetPreview();
			setStatus('Camera paused because the app left the foreground. Turn it on to resume.');
		}
	});
	window.addEventListener('pagehide', () => {
		if (activeStream) {
			activeStream.getTracks().forEach((track) => track.stop());
		}
		clearPhotoUrls();
		photoBlobUrls.forEach((url) => URL.revokeObjectURL(url));
	});

	async function initialize() {
		try {
			database = await openDatabase();
			await refreshLibrary();
			setStatus(selectedAlbumId
				? `Ready. New photos will be saved to “${getSelectedAlbum().name}”.`
				: 'Create an album before taking your first photo.');
		} catch (error) {
			startButton.disabled = true;
			createAlbumButton.disabled = true;
			setStatus(`Local photo storage is unavailable: ${error.message}`);
			emptyGallery.textContent = 'Your local photo library could not be opened.';
		}
	}

	void initialize();
})();
