class Stand {
  isPlaying = false;

  start() {
    this.isPlaying = true;
  }

  stop() {
    this.isPlaying = false;
  }

  update() {}
}

export const stand = new Stand();
