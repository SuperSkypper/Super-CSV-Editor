export function mountPropertyAutosave<T>(
	form: HTMLFormElement,
	status: HTMLElement,
	read: () => T | undefined,
	save: (value: T) => Promise<void>,
	initial: T | undefined,
	success: string,
): () => void {
	let savedKey = initial === undefined ? undefined : JSON.stringify(initial);
	let queued: { key: string } | undefined;
	let revision = 0;
	const report = (message: string, state: "success" | "error") => {
		status.setText(message);
		status.dataset.state = state;
	};
	const commit = () => {
		let value: T | undefined;
		try {
			value = read();
		} catch (error) {
			revision++;
			report(error instanceof Error ? error.message : String(error), "error");
			return;
		}
		if (value === undefined) return;
		const key = JSON.stringify(value);
		if (queued?.key === key) return;
		if (!queued && key === savedKey) {
			if (status.dataset.state === "error") report(success, "success");
			return;
		}
		const current = ++revision;
		const request = { key };
		queued = request;
		void save(value).then(() => {
			savedKey = key;
			if (current === revision) report(success, "success");
		}).catch(error => {
			if (current === revision) report(error instanceof Error ? error.message : String(error), "error");
		}).finally(() => {
			if (queued === request) queued = undefined;
		});
	};
	form.addEventListener("change", event => {
		if (!(event.target instanceof HTMLInputElement && event.target.type === "checkbox")) commit();
	});
	form.addEventListener("keydown", event => {
		if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement) || event.target.type !== "text" || event.isComposing) return;
		event.preventDefault();
		commit();
	});
	return commit;
}
