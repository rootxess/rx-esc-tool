import java.io.File;
import java.nio.file.*;
import java.security.*;

/** java Sign.java хранилище имя-ключа файл: рядом появится файл.sig. Пароли берутся из окружения. */
class Sign {
  public static void main(String[] a) throws Exception {
    KeyStore store = KeyStore.getInstance(new File(a[0]), System.getenv("RX_STORE_PASS").toCharArray());
    PrivateKey key = (PrivateKey) store.getKey(a[1], System.getenv("RX_KEY_PASS").toCharArray());
    Signature s = Signature.getInstance("SHA256withRSA");
    s.initSign(key);
    s.update(Files.readAllBytes(Path.of(a[2])));
    Files.write(Path.of(a[2] + ".sig"), s.sign());
  }
}
