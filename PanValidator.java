import java.io.BufferedReader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.StringTokenizer;
import java.util.regex.Pattern;

public class PanValidator {
    private static final Pattern PAN_PATTERN = Pattern.compile("[A-Z]{5}[0-9]{4}[A-Z]");

    public static void main(String[] args) throws IOException {
        if (args.length != 1) {
            System.err.println("Usage: java PanValidator <input-file>");
            System.exit(1);
        }

        try (BufferedReader reader = Files.newBufferedReader(Paths.get(args[0]))) {
            String line;
            while ((line = reader.readLine()) != null) {
                StringTokenizer tokens = new StringTokenizer(line);
                while (tokens.hasMoreTokens()) {
                    String pan = tokens.nextToken();
                    String result = PAN_PATTERN.matcher(pan).matches() ? "VALID" : "INVALID";
                    System.out.println(pan + ": " + result);
                }
            }
        }
    }
}
