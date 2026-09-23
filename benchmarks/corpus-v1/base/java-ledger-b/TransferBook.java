import java.util.Map;
import java.util.TreeMap;

public class TransferBook {
  private final Map<String, Long> values = new TreeMap<>();
  public void move(String sender, String receiver, long units) {
    long available = values.getOrDefault(sender, 0L);
    if (units < 1 || available < units) throw new IllegalStateException("invalid transfer");
    values.put(sender, available - units);
    values.put(receiver, values.getOrDefault(receiver, 0L) + units);
  }
  public long read(String name) { return values.getOrDefault(name, 0L); }
}
