/** 期の状態が合わない・指標が無い・組の顔ぶれが正しくないなど、利用者に理由を返して止める失敗。 */
export class R360Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R360Error";
  }
}
