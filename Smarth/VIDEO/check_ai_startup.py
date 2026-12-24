"""Verify native model loading in a worker while Tk's event loop runs."""
import threading
import numpy as np
import video_upscaler as app


def main():
    root = app.tk.Tk()
    root.withdraw()
    gui = app.VideoApp(root)
    done = threading.Event()
    failures = []

    def worker():
        try:
            model = app.make_model(next(iter(app.MODELS)), 128, "CPU",
                                   lambda kind, value: print(value))
            output, _ = model.enhance(np.full((16, 16, 3), 128, dtype=np.uint8), outscale=2)
            assert output.shape == (32, 32, 3), output.shape
            print("Background AI inference passed")
        except Exception as exc:
            failures.append(exc)
        finally:
            done.set()

    def poll():
        if done.is_set():
            root.quit()
        else:
            root.after(50, poll)

    threading.Thread(target=worker, daemon=True).start()
    root.after(50, poll)
    root.mainloop()
    root.destroy()
    if failures:
        raise failures[0]
    print("GUI worker startup passed")


if __name__ == "__main__":
    main()
